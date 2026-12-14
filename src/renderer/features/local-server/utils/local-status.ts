import type { LocalServerView } from "launcher/shared/local-servers.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";

/** The server's process as one word: online once Paper is ready. */
export function localStatusKey(
  local: Pick<LocalServerView, "phase" | "running" | "paperReady">,
): MessageKey {
  if (local.phase === "stopping") return "LocalServer.statusStopping";
  if (!local.running) return "LocalServer.statusOffline";
  return local.paperReady
    ? "LocalServer.statusOnline"
    : "LocalServer.statusStarting";
}
