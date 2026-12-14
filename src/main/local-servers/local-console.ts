import type { LocalConsoleState } from "launcher/shared/local-servers.ts";
import {
  validatePaperCommand,
  type PaperProcess,
} from "launcher/main/paper/paper-process.ts";

export function consoleState(process: PaperProcess): LocalConsoleState {
  const state = process.snapshot();
  return {
    lines: [...process.recentOutput()],
    running: state.running,
    paperReady: state.paperReady,
  };
}

/** A validated console line; `stop` and `restart` are lifecycle actions, not Paper input. */
export function parseConsoleInput(input: string): {
  command: string;
  lifecycle?: "stop" | "restart";
} {
  const command = validatePaperCommand(input);
  const lifecycle =
    /^(?:(?:minecraft|bukkit|spigot|paper):)?(stop|restart)(?:\s|$)/i
      .exec(command)?.[1]
      ?.toLowerCase();
  if (lifecycle === "stop" || lifecycle === "restart")
    return { command, lifecycle };
  return { command };
}
