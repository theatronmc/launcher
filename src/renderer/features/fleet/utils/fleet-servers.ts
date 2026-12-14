import type { LocalServerView } from "launcher/shared/local-servers.ts";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { FleetServer } from "launcher/renderer/features/fleet/types/fleet-server.ts";

/**
 * A server running on this computer is online or offline by its own process, which is fresher than
 * the engine's last heartbeat.
 */
export function overlayLocalRuntime(
  servers: readonly LauncherServer[],
  locals: readonly LocalServerView[],
): FleetServer[] {
  return servers.map((server) => {
    const local = locals.find(
      (row) => !row.earlier && row.serverId === server.id,
    );
    if (!local) return server;
    return {
      ...server,
      link: {
        onlinePlayers: null,
        pluginVersion: null,
        minecraftVersion: local.minecraftVersion,
        tps: null,
        lastSeenAt: null,
        ...server.link,
        status: local.running && local.paperReady ? "online" : "offline",
      },
    };
  });
}
