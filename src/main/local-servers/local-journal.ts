import { constants } from "node:fs";
import {
  access,
  copyFile,
  readdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { LocalPhase } from "launcher/shared/local-servers.ts";
import { isRecord, isString } from "launcher/shared/core/guards.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { log } from "launcher/main/platform/logger.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { RuntimeArtifacts } from "launcher/main/paper/artifacts.ts";

export const UUID =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const FINGERPRINT = /^[\da-f]{64}$/;

/** The instance a server was admitted by, as its discovery document named it then. */
export interface JournalInstance {
  instanceId: string;
  apiOrigin: string;
  panelOrigin: string;
  rootFingerprint: string | null;
}

export function journalInstance(instance: ActiveInstance): JournalInstance {
  return {
    instanceId: instance.instanceId,
    apiOrigin: instance.apiOrigin,
    panelOrigin: instance.panelOrigin,
    rootFingerprint: instance.rootFingerprint,
  };
}

/**
 * One journal per creation request: everything the launcher must remember about a local server.
 * Version 1, written by launchers built for one instance, names no instance; version 2 names the
 * one the server belongs to, and whether it was admitted there or bound to it on upgrade.
 */
export interface Journal {
  v: 1 | 2;
  id: string;
  instance?: JournalInstance;
  bound?: "admitted" | "migrated";
  tenantId: string;
  serverId: string | null;
  requestedServerId?: string;
  name: string;
  ramMb: number;
  target: PluginReleaseDownload;
  eulaAcceptedAt: string;
  artifacts?: RuntimeArtifacts;
  /** The port the launcher shows; the front door listens on it. */
  minecraftPort?: number;
  /** Paper's own loopback port, reached only through the front door. */
  paperPort?: number;
  mapPort?: number;
  phase: LocalPhase;
  complete: boolean;
  runtimeInstalled?: boolean;
  /** The Online Sharing switch; sharing resumes with the server while it is on. */
  onlineSharing?: boolean;
}

export const JOURNAL_FILE = "launcher.json";
const V1_BACKUP_PREFIX = `${JOURNAL_FILE}.v1-backup-`;

export async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function readIfExists(path: string): Promise<string | null> {
  return (await exists(path)) ? readFile(path, "utf8") : null;
}

export async function saveJournal(
  directory: string,
  journal: Journal,
): Promise<void> {
  const path = join(directory, JOURNAL_FILE);
  await writeFile(`${path}.tmp`, JSON.stringify(journal), { mode: 0o600 });
  await rename(`${path}.tmp`, path);
}

function validPort(port: unknown): boolean {
  return (
    port === undefined ||
    (typeof port === "number" &&
      Number.isInteger(port) &&
      port >= 1 &&
      port <= 65535)
  );
}

function isJournalInstance(value: unknown): value is JournalInstance {
  return (
    isRecord(value) &&
    isString(value.instanceId) &&
    UUID.test(value.instanceId) &&
    isString(value.apiOrigin) &&
    !!value.apiOrigin &&
    isString(value.panelOrigin) &&
    !!value.panelOrigin &&
    (value.rootFingerprint === null ||
      (isString(value.rootFingerprint) &&
        FINGERPRINT.test(value.rootFingerprint)))
  );
}

function hasVersion(value: Record<string, unknown>): boolean {
  if (value.v === 1) return true;
  return (
    value.v === 2 &&
    isJournalInstance(value.instance) &&
    (value.bound === "admitted" || value.bound === "migrated")
  );
}

function isJournal(value: unknown, folder: string): value is Journal {
  return (
    isRecord(value) &&
    hasVersion(value) &&
    value.id === folder &&
    isString(value.tenantId) &&
    UUID.test(value.tenantId) &&
    isString(value.eulaAcceptedAt) &&
    !!value.eulaAcceptedAt &&
    isRecord(value.target) &&
    isString(value.target.targetId) &&
    !!value.target.targetId &&
    typeof value.ramMb === "number" &&
    Number.isInteger(value.ramMb) &&
    value.ramMb > 0 &&
    typeof value.name === "string" &&
    typeof value.complete === "boolean" &&
    (value.requestedServerId === undefined ||
      (isString(value.requestedServerId) &&
        value.requestedServerId === value.serverId)) &&
    (value.serverId === null ||
      (isString(value.serverId) && UUID.test(value.serverId))) &&
    [value.minecraftPort, value.paperPort, value.mapPort].every(validPort)
  );
}

/**
 * Reads every server's journal under `root`. A damaged installation must not prevent login or
 * recovery of healthy runtimes: its directory is preserved, never repaired, and reported.
 */
export async function loadJournals(
  root: string,
): Promise<{ journals: Journal[]; unreadable: boolean }> {
  const journals: Journal[] = [];
  let unreadable = false;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !UUID.test(entry.name)) continue;
    try {
      const file = join(root, entry.name, JOURNAL_FILE);
      if (!(await exists(file))) continue;
      const journal = JSON.parse(
        await readFile(file, "utf8"),
      ) as Journal | null;
      if (!isJournal(journal, entry.name))
        throw new AuthoredError("Main.local.journalInvalid");
      if (journal.v === 1) {
        delete journal.instance;
        delete journal.bound;
      }
      journal.phase = journal.complete ? "stopped" : "failed";
      journals.push(journal);
    } catch (error) {
      log.warn("local", "Unreadable server journal; files preserved", {
        folder: entry.name,
        error,
      });
      unreadable = true;
    }
  }
  return { journals, unreadable };
}

/**
 * Copies a version 1 journal beside itself before it is first written as version 2, so an earlier
 * launcher can be given it back. One copy per server: an existing one is never replaced.
 */
export async function backupV1Journal(
  directory: string,
  now = new Date(),
): Promise<void> {
  if (
    (await readdir(directory)).some((name) => name.startsWith(V1_BACKUP_PREFIX))
  )
    return;
  await copyFile(
    join(directory, JOURNAL_FILE),
    join(
      directory,
      `${V1_BACKUP_PREFIX}${now.toISOString().replace(/[:.]/g, "-")}`,
    ),
    constants.COPYFILE_EXCL,
  );
}
