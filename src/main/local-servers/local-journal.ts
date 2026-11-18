import { access, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { LocalPhase } from "launcher/shared/local-servers.ts";
import { isRecord, isString } from "launcher/shared/core/guards.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { log } from "launcher/main/platform/logger.ts";
import type { RuntimeArtifacts } from "launcher/main/paper/artifacts.ts";

export const UUID =
  /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** One journal per creation request: everything the launcher must remember about a local server. */
export interface Journal {
  v: 1;
  id: string;
  tenantId: string;
  serverId: string | null;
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

function isJournal(value: unknown, folder: string): value is Journal {
  return (
    isRecord(value) &&
    value.v === 1 &&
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
