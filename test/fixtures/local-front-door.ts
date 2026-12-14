import type { LocalRuntime } from "launcher/main/local-servers/local-runtime.ts";
import type { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import type { FrontDoor } from "launcher/main/sharing/front-door.ts";

/**
 * Gives a stopped local server the front door a running Paper would have opened, so sharing can
 * start without Java and Paper. `LocalServers` has no seam for it: its runtimes are private and
 * only `startPaper` opens a door, so this reaches in.
 */
export function attachFrontDoor(
  local: LocalServers,
  id: string,
  door: FrontDoor,
): void {
  const runtime = (
    local as unknown as { runtimes: Map<string, LocalRuntime> }
  ).runtimes.get(id);
  if (!runtime) throw new Error(`No local server ${id}`);
  runtime.frontDoor = door;
}
