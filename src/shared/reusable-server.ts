import type { LauncherServer } from "launcher/shared/ipc.ts";

export function canReuse(server: LauncherServer) {
  return (
    server.active &&
    server.minecraftVersion === null &&
    (!server.link || server.link.status === "never-connected")
  );
}
