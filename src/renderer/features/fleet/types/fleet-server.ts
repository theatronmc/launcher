import type { ServerLinkState } from "launcher/shared/core/server-links.ts";
import type { LauncherServer } from "launcher/shared/ipc.ts";

export type FleetLink = Pick<
  ServerLinkState,
  | "status"
  | "onlinePlayers"
  | "pluginVersion"
  | "minecraftVersion"
  | "tps"
  | "lastSeenAt"
>;

/** What the fleet shows of a server: the engine's row with its link, local state folded in. */
export type FleetServer = Pick<
  LauncherServer,
  "id" | "name" | "active" | "minecraftVersion"
> & { link: FleetLink | null };
