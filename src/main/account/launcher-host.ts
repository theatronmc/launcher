import { resolveInterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import type {
  InstanceSummary,
  LauncherCommand,
  LauncherResult,
  LauncherState,
} from "launcher/shared/ipc.ts";
import { SharingRefused } from "launcher/shared/sharing-refused.ts";
import {
  activeInstance,
  type ActiveInstance,
} from "launcher/main/instance/active-instance.ts";
import type { DiscoveredInstance } from "launcher/main/instance/discover-instance.ts";
import { discoveryProblemMessage } from "launcher/main/instance/discovery-problem.ts";
import type { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import type { InstanceProfile } from "launcher/main/instance/profile-store.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { setMainLanguage, t } from "launcher/main/platform/language.ts";
import { log } from "launcher/main/platform/logger.ts";
import { emptyState } from "launcher/main/account/account-session.ts";
import { errorMessage } from "launcher/main/account/api-errors.ts";
import type {
  LanguageHooks,
  LauncherClient,
} from "launcher/main/account/launcher-client.ts";
import type { LocalServersPort } from "launcher/main/account/local-servers-port.ts";

/** How often an offline instance is looked for again while the renderer asks for state. */
const OFFLINE_RECHECK_MS = 30_000;

const PROFILE_COMMANDS = new Set<LauncherCommand["kind"]>([
  "discoverInstance",
  "addProfile",
  "selectProfile",
  "removeProfile",
]);

/** What answers without an instance: the screens that let a person connect one. */
const WITHOUT_INSTANCE = new Set<LauncherCommand["kind"]>([
  "state",
  "localState",
  "cancelOAuth",
]);

type ProfileCommand = Extract<
  LauncherCommand,
  {
    kind: "discoverInstance" | "addProfile" | "selectProfile" | "removeProfile";
  }
>;

export interface LauncherHostOptions {
  profiles: InstanceProfiles;
  /** Builds the account client of one profile, bound to that profile's origins and session. */
  createClient: (profile: InstanceProfile) => LauncherClient;
  /** Ends a removed profile's stored session at its own API origin, best effort. */
  endSession: (profile: InstanceProfile) => Promise<void>;
  parseCommand: (input: unknown) => LauncherCommand;
  /** The address this build offers on first run. */
  defaultInstance: string | null;
  languageHooks?: LanguageHooks;
  now?: () => number;
}

function summary(instance: DiscoveredInstance): InstanceSummary {
  return {
    panelOrigin: instance.panelOrigin,
    apiOrigin: instance.apiOrigin,
    instanceId: instance.instanceId,
    pluginTargets: instance.plugin.targets.length,
    onlineSharing: instance.capabilities.onlineSharing !== null,
  };
}

/**
 * The launcher's one active instance and its account client. Every command reaches the client of
 * the active profile only; switching closes that client (its sign-in, its requests, its tokens)
 * before the next profile's is built, so nothing of one instance is ever sent to another.
 */
export class LauncherHost {
  private client: LauncherClient | null = null;
  private connected: ActiveInstance | null = null;
  private local: LocalServersPort | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();
  private switching = 0;
  private unavailable = false;
  private readonly profiles: InstanceProfiles;
  private readonly createClient: LauncherHostOptions["createClient"];
  private readonly endSession: LauncherHostOptions["endSession"];
  private readonly parseCommand: LauncherHostOptions["parseCommand"];
  private readonly defaultInstance: string | null;
  private readonly languageHooks: LanguageHooks;
  private readonly now: () => number;

  constructor(options: LauncherHostOptions) {
    this.profiles = options.profiles;
    this.createClient = options.createClient;
    this.endSession = options.endSession;
    this.parseCommand = options.parseCommand;
    this.defaultInstance = options.defaultInstance;
    this.languageHooks = options.languageHooks ?? {};
    this.now = options.now ?? Date.now;
  }

  /** Loads the saved profiles and checks the active one before anything is sent to it. */
  initialize(): Promise<void> {
    this.ready = this.enqueue(async () => {
      try {
        await this.profiles.load();
      } catch (error) {
        this.unavailable = true;
        log.error("instance", "Saved instances could not be loaded", {
          error,
        });
        return;
      }
      await this.recheckActive().catch((error: unknown) => {
        log.error("instance", "Could not open the active instance", {
          error,
        });
      });
    });
    return this.ready;
  }

  language() {
    return (
      this.client?.language() ??
      resolveInterfaceLanguage({ system: this.languageHooks.system?.() ?? [] })
    );
  }

  /** The instance local servers and the account client use right now. */
  activeInstance(): ActiveInstance | null {
    return this.connected;
  }

  attachLocalServers(local: LocalServersPort): void {
    this.local = local;
    if (this.client && this.connected) {
      local.bindInstance(this.connected);
      this.client.attachLocalServers(local);
    }
  }

  /** Ends a pending browser sign-in, as the app quits. */
  cancelSignIn(): void {
    void this.client?.invoke({ kind: "cancelOAuth" });
  }

  /** Local servers reach the instance through whichever client is active when they ask. */
  runtimeCloud(): RuntimeCloud {
    const current = async (): Promise<RuntimeCloud> => {
      await this.ready;
      if (!this.client || this.switching)
        throw new AuthoredError("Main.errors.noInstance");
      return this.client.runtimeCloud();
    };
    return {
      authorize: async (tenantId, allowOffline) =>
        (await current()).authorize(tenantId, allowOffline),
      admit: async (tenantId, body) => (await current()).admit(tenantId, body),
      enrollment: async (tenantId, serverId) =>
        (await current()).enrollment(tenantId, serverId),
      link: async (tenantId, serverId) =>
        (await current()).link(tenantId, serverId),
      extensions: async (tenantId, serverId) =>
        (await current()).extensions(tenantId, serverId),
      publicAddressToken: async (tenantId, serverId) => {
        const cloud = await current().catch(() => {
          throw new SharingRefused("signed_out");
        });
        return cloud.publicAddressToken(tenantId, serverId);
      },
    };
  }

  async invoke(input: unknown): Promise<LauncherResult> {
    await this.ready;
    let command: LauncherCommand | null;
    try {
      command = this.parseCommand(input);
    } catch {
      command = null;
    }
    if (command && PROFILE_COMMANDS.has(command.kind)) {
      const profileCommand = command as ProfileCommand;
      return this.enqueue(() => this.profileCommand(profileCommand));
    }
    if (command?.kind === "state") await this.recheckIfOffline();
    const client = this.client;
    if (!client || this.switching) return this.withoutClient(command);
    const result = await client.invoke(input);
    if (client !== this.client)
      return this.failure(t("Main.errors.accountChanging"));
    return { ...result, state: this.decorate(result.state) };
  }

  /** Runs `work` after every profile change already queued. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private decorate(state: LauncherState): LauncherState {
    return {
      ...state,
      profiles: this.profiles.views(),
      activeProfileId: this.profiles.active?.id ?? null,
      defaultInstance: this.defaultInstance,
      profilesWarning: this.profiles.recoveryWarning,
    };
  }

  private state(): LauncherState {
    if (this.client && !this.switching)
      return this.decorate(this.client.currentState());
    const language = this.language();
    if (setMainLanguage(language)) this.languageHooks.changed?.(language);
    return this.decorate({ ...emptyState(), language });
  }

  private failure(message: string): LauncherResult {
    return { ok: false, message, state: this.state() };
  }

  /** Why the launcher cannot reach an account now: the active profile's problem, or no profile. */
  private noInstanceMessage(): string {
    const active = this.profiles.active;
    return (
      (active && this.profiles.message(active.id)) ??
      t("Main.errors.noInstance")
    );
  }

  private withoutClient(command: LauncherCommand | null): LauncherResult {
    if (!command) {
      const state = this.state();
      log.warn("ipc", "Rejected malformed command");
      return { ok: false, message: t("Main.errors.invalidRequest"), state };
    }
    if (WITHOUT_INSTANCE.has(command.kind))
      return { ok: true, state: this.state() };
    if (this.switching) return this.failure(t("Main.errors.accountChanging"));
    return this.failure(this.noInstanceMessage());
  }

  private async profileCommand(
    command: ProfileCommand,
  ): Promise<LauncherResult> {
    if (this.unavailable && command.kind !== "discoverInstance")
      return this.failure(t("Main.errors.generic"));
    try {
      switch (command.kind) {
        case "discoverInstance": {
          const found = await this.profiles.discover(command.address);
          if (!found.ok)
            return this.failure(discoveryProblemMessage(found.problem));
          return {
            ok: true,
            state: this.state(),
            instance: summary(found.instance),
          };
        }
        case "addProfile": {
          const found = await this.profiles.discover(command.address);
          if (!found.ok)
            return this.failure(discoveryProblemMessage(found.problem));
          const saved = this.profiles
            .views()
            .find((view) => view.instanceId === found.instance.instanceId);
          this.assertCanLeave(saved?.id ?? null);
          const profile = await this.profiles.save(found.instance);
          return await this.activate(profile.id);
        }
        case "selectProfile": {
          if (!this.profiles.get(command.profileId))
            return this.failure(t("Main.errors.invalidRequest"));
          this.assertCanLeave(command.profileId);
          return await this.activate(command.profileId);
        }
        case "removeProfile": {
          const profile = this.profiles.get(command.profileId);
          if (!profile) return this.failure(t("Main.errors.invalidRequest"));
          if (profile.id === this.profiles.active?.id) {
            this.assertCanLeave(null);
            await this.leave();
          }
          if (await this.stillServed(profile.id))
            await this.endSession(profile);
          await this.profiles.remove(profile.id);
          return { ok: true, state: this.state() };
        }
      }
    } catch (error) {
      log.warn("instance", `${command.kind} failed`, { error });
      return this.failure(errorMessage(error));
    }
  }

  /** Leaving the active profile for `next` waits until no local server is in use. */
  private assertCanLeave(next: string | null): void {
    const active = this.profiles.active;
    if (active && active.id !== next && this.local?.busy())
      throw new AuthoredError("Main.errors.stopServersToSwitch");
  }

  /**
   * Makes `id` the active profile, checking it first. The answer carries the new account's state
   * when the profile can be used.
   */
  private async activate(id: string): Promise<LauncherResult> {
    this.switching++;
    try {
      if (this.profiles.active?.id !== id) {
        await this.leave();
        await this.profiles.select(id);
      }
      await this.recheckActive();
    } finally {
      this.switching--;
    }
    const client = this.client;
    if (!client) return this.failure(this.noInstanceMessage());
    const result = await client.invoke({ kind: "state" });
    return { ...result, state: this.decorate(result.state) };
  }

  /** Closes the active client and unbinds local servers: nothing more reaches that instance. */
  private async leave(): Promise<void> {
    await this.disconnect();
    this.local?.bindInstance(null);
  }

  private async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connected = null;
    if (!client) return;
    this.local?.accountChanged(false);
    await client.close();
  }

  private connect(profile: InstanceProfile): void {
    const instance = activeInstance(profile);
    const client = this.createClient(profile);
    this.local?.bindInstance(instance);
    if (this.local) client.attachLocalServers(this.local);
    this.client = client;
    this.connected = instance;
    log.info("instance", "Connected", {
      profile: profile.id,
      api: profile.apiOrigin,
      panel: profile.panelOrigin,
    });
  }

  /**
   * Discovers the active profile again. A blocked or refused profile loses its client; a usable
   * one keeps it unless its origins moved, in which case a new client is bound to them.
   */
  private async recheckActive(): Promise<void> {
    const active = this.profiles.active;
    if (!active) return;
    const status = await this.profiles.recheck(active.id);
    const profile = this.profiles.get(active.id);
    if (!profile || (status !== "ready" && status !== "offline")) {
      await this.leave();
      return;
    }
    const connected = this.connected;
    if (
      this.client &&
      connected?.apiOrigin === profile.apiOrigin &&
      connected.panelOrigin === profile.panelOrigin
    ) {
      this.connected = activeInstance(profile);
      this.local?.bindInstance(this.connected);
      return;
    }
    await this.disconnect();
    this.connect(profile);
  }

  private async stillServed(id: string): Promise<boolean> {
    const status = this.profiles.status(id);
    if (status === "blocked" || status === "offline") return false;
    return (await this.profiles.recheck(id).catch(() => null)) === "ready";
  }

  private async recheckIfOffline(): Promise<void> {
    const active = this.profiles.active;
    if (
      !active ||
      this.profiles.status(active.id) !== "offline" ||
      this.now() - this.profiles.checkedAt(active.id) < OFFLINE_RECHECK_MS
    )
      return;
    await this.enqueue(async () => {
      if (
        this.profiles.active?.id === active.id &&
        this.profiles.status(active.id) === "offline"
      )
        await this.recheckActive().catch((error: unknown) => {
          log.warn("instance", "Could not check the instance again", {
            error,
          });
        });
    });
  }
}
