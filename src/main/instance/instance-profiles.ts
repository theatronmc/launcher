import { randomUUID } from "node:crypto";
import { access, rm } from "node:fs/promises";
import { join } from "node:path";
import type {
  InstanceProfileStatus,
  InstanceProfileView,
} from "launcher/shared/ipc.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { t } from "launcher/main/platform/language.ts";
import { log } from "launcher/main/platform/logger.ts";
import {
  discoverInstance,
  type DiscoveredInstance,
  type DiscoveryResult,
} from "launcher/main/instance/discover-instance.ts";
import {
  discoveryProblemMessage,
  type DiscoveryProblem,
} from "launcher/main/instance/discovery-problem.ts";
import {
  emptyProfiles,
  profileStore,
  type InstanceProfile,
  type ProfilesFile,
} from "launcher/main/instance/profile-store.ts";

/** The encrypted session file inside a profile's directory. */
export const PROFILE_SESSION_FILE = "session.enc";

/** Where an earlier launcher, built for one instance, kept its one session. */
export interface LegacySession {
  /** The old `session.enc`. */
  file: string;
  /** The address this build offers on first run. */
  defaultInstance: string | null;
  /** The API origin the earlier build was compiled for. */
  apiOrigin: string | null;
  /** Moves the session into a profile's `directory`, bound to `apiOrigin`. */
  moveTo: (directory: string, apiOrigin: string) => Promise<void>;
}

export interface InstanceProfilesOptions {
  /** The launcher's data directory: `profiles.json` and `profiles/<id>/` live here. */
  directory: string;
  discover?: (address: string) => Promise<DiscoveryResult>;
  legacySession?: LegacySession;
  now?: () => Date;
}

type Check =
  | { status: "ready" }
  | { status: "offline" | "blocked"; origin: string }
  | { status: "problem"; problem: DiscoveryProblem }
  | { status: "problem"; moved: true; origin: string };

/** Unreachable for now, as opposed to refused: the profile keeps its document and its session. */
export function isOffline(problem: DiscoveryProblem): boolean {
  return (
    problem.code === "unreachable" ||
    problem.code === "timeout" ||
    (problem.code === "http-error" && problem.status >= 500)
  );
}

function sameOrigins(
  a: Pick<InstanceProfile, "panelOrigin" | "apiOrigin">,
  b: Pick<InstanceProfile, "panelOrigin" | "apiOrigin">,
): boolean {
  return a.panelOrigin === b.panelOrigin && a.apiOrigin === b.apiOrigin;
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * The saved Theatron instances and which one is active. A profile is only ever reached through
 * the address it was saved with, and only while that address still serves the same instance.
 */
export class InstanceProfiles {
  private file: ProfilesFile = emptyProfiles();
  private readonly checks = new Map<string, Check & { at: number }>();
  private readonly store;
  private readonly directory: string;
  private readonly discoverAddress: (
    address: string,
  ) => Promise<DiscoveryResult>;
  private readonly legacy: LegacySession | undefined;
  private readonly now: () => Date;
  private unreadable = false;

  constructor(options: InstanceProfilesOptions) {
    this.directory = options.directory;
    this.store = profileStore(options.directory);
    this.discoverAddress =
      options.discover ?? ((address) => discoverInstance(address));
    this.legacy = options.legacySession;
    this.now = options.now ?? (() => new Date());
  }

  /** Reads the saved profiles, then settles an earlier launcher's session if it can. */
  async load(): Promise<void> {
    const read = await this.store.read(this.now());
    if (read.ok) this.file = read.file;
    else {
      this.unreadable = true;
      log.error("instance", "Saved instances unreadable; moved aside", {
        path: read.movedTo,
      });
    }
    await this.migrateLegacySession();
    log.info("instance", "Instances loaded", {
      profiles: this.file.profiles.length,
      active: this.file.activeProfileId,
    });
  }

  get recoveryWarning(): string | null {
    return this.unreadable ? t("Instance.profile.unreadable") : null;
  }

  get active(): InstanceProfile | null {
    return this.get(this.file.activeProfileId) ?? null;
  }

  get(id: string | null): InstanceProfile | undefined {
    return this.file.profiles.find((profile) => profile.id === id);
  }

  status(id: string): InstanceProfileStatus {
    return this.checks.get(id)?.status ?? "ready";
  }

  /** When the profile was last checked, in ms since the epoch; 0 if never. */
  checkedAt(id: string): number {
    return this.checks.get(id)?.at ?? 0;
  }

  /** The profile's own directory; its session and nothing else of another profile's. */
  directoryOf(id: string): string {
    if (!this.get(id)) throw new Error("Unknown instance profile");
    return join(this.directory, "profiles", id);
  }

  message(id: string): string | null {
    const check = this.checks.get(id);
    switch (check?.status) {
      case undefined:
      case "ready":
        return null;
      case "offline":
        return t("Instance.profile.offline", { origin: check.origin });
      case "blocked":
        return t("Instance.profile.otherInstance", { origin: check.origin });
      case "problem":
        return "moved" in check
          ? t("Instance.profile.addressChanged", { origin: check.origin })
          : discoveryProblemMessage(check.problem);
    }
  }

  views(): InstanceProfileView[] {
    return this.file.profiles.map((profile) => ({
      id: profile.id,
      label: new URL(profile.panelOrigin).host,
      panelOrigin: profile.panelOrigin,
      apiOrigin: profile.apiOrigin,
      instanceId: profile.instanceId,
      status: this.status(profile.id),
      message: this.message(profile.id),
      onlineSharing: profile.discovery.capabilities.onlineSharing !== null,
    }));
  }

  discover(address: string): Promise<DiscoveryResult> {
    return this.discoverAddress(address);
  }

  /**
   * Saves a discovered instance. An instance already saved at the same origins keeps its profile,
   * and with it its session; only its document is brought up to date. One saved at other origins
   * is refused: its session is bound to the API origin that issued it.
   */
  async save(instance: DiscoveredInstance): Promise<InstanceProfile> {
    const { discoveredAt, ...discovery } = instance;
    const existing = this.file.profiles.find(
      (profile) => profile.instanceId === discovery.instanceId,
    );
    if (existing && !sameOrigins(existing, discovery))
      throw new AuthoredError("Instance.profile.savedElsewhere", {
        origin: existing.panelOrigin,
      });
    const profile: InstanceProfile = {
      id: existing?.id ?? randomUUID(),
      instanceId: discovery.instanceId,
      panelOrigin: discovery.panelOrigin,
      apiOrigin: discovery.apiOrigin,
      discovery,
      addedAt: existing?.addedAt ?? discoveredAt,
      lastDiscoveredAt: discoveredAt,
    };
    this.file = {
      ...this.file,
      profiles: existing
        ? this.file.profiles.map((row) => (row === existing ? profile : row))
        : [...this.file.profiles, profile],
    };
    await this.store.write(this.file);
    this.checks.set(profile.id, { status: "ready", at: this.now().getTime() });
    if (!existing)
      log.info("instance", "Instance saved", {
        profile: profile.id,
        instance: profile.instanceId,
        panel: profile.panelOrigin,
      });
    return profile;
  }

  async select(id: string | null): Promise<void> {
    if (id !== null && !this.get(id)) throw new Error("Unknown profile");
    if (this.file.activeProfileId === id) return;
    this.file = { ...this.file, activeProfileId: id };
    await this.store.write(this.file);
    log.info("instance", "Active instance", { profile: id });
  }

  /** Forgets the profile and deletes its directory, session included. */
  async remove(id: string): Promise<void> {
    const directory = this.directoryOf(id);
    await rm(directory, { recursive: true, force: true });
    this.file = {
      ...this.file,
      profiles: this.file.profiles.filter((profile) => profile.id !== id),
      activeProfileId:
        this.file.activeProfileId === id ? null : this.file.activeProfileId,
    };
    await this.store.write(this.file);
    this.checks.delete(id);
    log.info("instance", "Instance removed", { profile: id });
  }

  /**
   * Discovers the profile's panel again. The same instance at the same origins updates the saved
   * document; at other origins it is a problem, and another instance at that address blocks the
   * profile. A profile is never rebound on its own.
   */
  async recheck(id: string): Promise<InstanceProfileStatus> {
    const profile = this.get(id);
    if (!profile) throw new Error("Unknown profile");
    const found = await this.discoverAddress(profile.panelOrigin);
    let check: Check;
    if (
      found.ok &&
      found.instance.instanceId === profile.instanceId &&
      sameOrigins(profile, found.instance)
    ) {
      await this.save(found.instance);
      check = { status: "ready" };
    } else if (found.ok && found.instance.instanceId === profile.instanceId)
      check = { status: "problem", moved: true, origin: profile.panelOrigin };
    else if (found.ok)
      check = { status: "blocked", origin: profile.panelOrigin };
    else if (isOffline(found.problem))
      check = { status: "offline", origin: profile.panelOrigin };
    else check = { status: "problem", problem: found.problem };
    if (this.status(id) !== check.status || check.status !== "ready")
      log.info("instance", "Instance checked", {
        profile: id,
        status: check.status,
        problem: found.ok ? undefined : found.problem.code,
        moved: "moved" in check || undefined,
      });
    this.checks.set(id, { ...check, at: this.now().getTime() });
    return check.status;
  }

  /**
   * Moves an earlier launcher's `session.enc` into the profile of the instance it belonged to,
   * bound to that profile's API origin: only when this build's default instance is that instance,
   * proven by the API origin the earlier build was compiled for. Anything else leaves the file
   * where it is, so signing in again is the worst case. An unreachable instance is tried again at
   * the next start.
   */
  private async migrateLegacySession(): Promise<void> {
    const legacy = this.legacy;
    if (!legacy || this.file.legacySession || !(await exists(legacy.file)))
      return;
    const keep = async (reason: string) => {
      log.info("instance", "Earlier session kept in place; sign in again", {
        reason,
      });
      this.file = { ...this.file, legacySession: "kept" };
      await this.store.write(this.file);
    };
    if (!legacy.defaultInstance || !legacy.apiOrigin)
      return keep("no-default-instance");
    const found = await this.discoverAddress(legacy.defaultInstance);
    if (!found.ok) {
      if (isOffline(found.problem)) {
        log.info("instance", "Earlier session waits for its instance", {
          problem: found.problem.code,
        });
        return;
      }
      return keep(found.problem.code);
    }
    if (found.instance.apiOrigin !== legacy.apiOrigin)
      return keep("api-origin-changed");
    const saved = this.file.profiles.find(
      (profile) => profile.instanceId === found.instance.instanceId,
    );
    if (saved && !sameOrigins(saved, found.instance))
      return keep("saved-elsewhere");
    const profile = await this.save(found.instance);
    const directory = this.directoryOf(profile.id);
    if (await exists(join(directory, PROFILE_SESSION_FILE)))
      return keep("profile-signed-in");
    try {
      await legacy.moveTo(directory, profile.apiOrigin);
    } catch (error) {
      log.warn("instance", "Earlier session could not be moved", { error });
      return keep("unreadable");
    }
    this.file = {
      ...this.file,
      legacySession: "moved",
      activeProfileId: this.file.activeProfileId ?? profile.id,
    };
    await this.store.write(this.file);
    log.info("instance", "Earlier session moved to its instance", {
      profile: profile.id,
    });
  }
}
