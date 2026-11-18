import type { LauncherCommand, LauncherResult } from "launcher/shared/ipc.ts";

/** Runs a command under the launcher's foreground busy lock. */
export type Invoke = (
  command: LauncherCommand,
) => Promise<LauncherResult | undefined>;

/**
 * Runs a command outside the busy lock (filesystem and settings reads and writes), bound to the
 * current session: it rejects if the session changed meanwhile.
 */
export type Request = (command: LauncherCommand) => Promise<LauncherResult>;
