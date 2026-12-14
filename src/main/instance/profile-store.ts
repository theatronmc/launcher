import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord, isString } from "launcher/shared/core/guards.ts";
import {
  isInstanceDiscovery,
  type InstanceDiscovery,
} from "launcher/shared/core/instance-discovery.ts";
import { isMissingFile } from "launcher/main/platform/missing-file.ts";

export const PROFILES_FILE = "profiles.json";

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;

/** One saved Theatron instance. Its secrets live in their own directory, never in this record. */
export interface InstanceProfile {
  /** A local random id, which also names the profile's directory. */
  id: string;
  instanceId: string;
  panelOrigin: string;
  apiOrigin: string;
  /** The last document that passed every discovery check. */
  discovery: InstanceDiscovery;
  addedAt: string;
  lastDiscoveredAt: string;
}

export interface ProfilesFile {
  version: 1;
  profiles: InstanceProfile[];
  activeProfileId: string | null;
  /**
   * What became of the single `session.enc` an earlier launcher kept: moved into a profile, or
   * kept where it was. Absent while that is still undecided.
   */
  legacySession?: "moved" | "kept";
}

export const emptyProfiles = (): ProfilesFile => ({
  version: 1,
  profiles: [],
  activeProfileId: null,
});

function isTimestamp(value: unknown): value is string {
  return isString(value) && !Number.isNaN(Date.parse(value));
}

function isProfile(value: unknown): value is InstanceProfile {
  if (!isRecord(value)) return false;
  const { discovery } = value;
  return (
    isString(value.id) &&
    UUID.test(value.id) &&
    isInstanceDiscovery(discovery) &&
    value.instanceId === discovery.instanceId &&
    value.panelOrigin === discovery.panelOrigin &&
    value.apiOrigin === discovery.apiOrigin &&
    isTimestamp(value.addedAt) &&
    isTimestamp(value.lastDiscoveredAt)
  );
}

/** Strict: every profile whole, ids and instances unique, the active one among them. */
export function isProfilesFile(value: unknown): value is ProfilesFile {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    !Array.isArray(value.profiles) ||
    !value.profiles.every(isProfile)
  )
    return false;
  const profiles = value.profiles;
  const ids = new Set(profiles.map((profile) => profile.id));
  const instances = new Set(profiles.map((profile) => profile.instanceId));
  return (
    ids.size === profiles.length &&
    instances.size === profiles.length &&
    (value.activeProfileId === null ||
      (isString(value.activeProfileId) && ids.has(value.activeProfileId))) &&
    (value.legacySession === undefined ||
      value.legacySession === "moved" ||
      value.legacySession === "kept")
  );
}

export type ProfilesRead =
  { ok: true; file: ProfilesFile } | { ok: false; movedTo: string };

/** `profiles.json` in the launcher's data directory, written whole through a temporary file. */
export function profileStore(directory: string) {
  const path = join(directory, PROFILES_FILE);
  return {
    /**
     * The saved profiles, or none on first run. A file that fails validation is moved aside to
     * `profiles.json.corrupt-<time>`, never overwritten, so nothing it held is lost.
     */
    async read(now = new Date()): Promise<ProfilesRead> {
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (error) {
        if (isMissingFile(error)) return { ok: true, file: emptyProfiles() };
        throw error;
      }
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        value = undefined;
      }
      if (isProfilesFile(value)) return { ok: true, file: value };
      const movedTo = `${path}.corrupt-${now.toISOString().replace(/[:.]/g, "-")}`;
      await rename(path, movedTo);
      return { ok: false, movedTo };
    },
    async write(file: ProfilesFile): Promise<void> {
      await mkdir(directory, { recursive: true, mode: 0o700 });
      await writeFile(`${path}.tmp`, JSON.stringify(file, null, 2), {
        mode: 0o600,
      });
      await rename(`${path}.tmp`, path);
    },
  };
}
