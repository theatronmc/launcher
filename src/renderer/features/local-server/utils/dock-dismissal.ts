import type { LocalServerView } from "launcher/shared/local-servers.ts";

type DockRow = Pick<
  LocalServerView,
  "id" | "busy" | "phase" | "running" | "message"
>;

/**
 * What a dock row is saying, as far as hiding it goes: a row stays hidden until this changes.
 * Busy counts as one thing, so a server hidden while it installs or starts stays hidden through
 * its steps and returns with how it ended (ready, stopped, failed) or with a new message.
 */
export function dockRowSignature(
  local: Pick<LocalServerView, "busy" | "phase" | "running" | "message">,
): string {
  return local.busy
    ? "busy"
    : `${local.phase}:${String(local.running)}:${local.message ?? ""}`;
}

/** The rows still to show: those never hidden, or hidden while they said something else. */
export function undismissedRows<T extends DockRow>(
  servers: readonly T[],
  dismissed: Readonly<Record<string, string>>,
): T[] {
  return servers.filter(
    (local) => dismissed[local.id] !== dockRowSignature(local),
  );
}
