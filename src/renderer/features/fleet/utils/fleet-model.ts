import type {
  ServerLinkState,
  ServerLinkStatus,
} from "launcher/shared/core/server-links.ts";

export type FleetFilter = ServerLinkStatus | "deactivated";
export type FleetTab = FleetFilter | "all";

const FLEET_FILTER_ORDER: readonly FleetFilter[] = [
  "online",
  "offline",
  "deactivated",
  "never-connected",
];
const FLEET_TAB_ORDER: readonly FleetTab[] = ["all", ...FLEET_FILTER_ORDER];

export type FleetMetrics = Pick<
  ServerLinkState,
  "status" | "onlinePlayers" | "tps"
>;

function fleetBucket(active: boolean, status: ServerLinkStatus): FleetFilter {
  return active ? status : "deactivated";
}

/** Counts, live metrics and the filtered, ordered list; a deactivated server adds no metrics. */
export function deriveFleetView<
  T extends { id: string; name: string; active?: boolean },
>(
  servers: readonly T[],
  links: ReadonlyMap<string, FleetMetrics>,
  filter: FleetTab | null,
  filterLabels: Record<FleetTab, string>,
) {
  const counts: Record<FleetFilter, number> = {
    online: 0,
    offline: 0,
    deactivated: 0,
    "never-connected": 0,
  };
  let playersOnline = 0;
  let tpsSum = 0;
  let tpsCount = 0;
  let busiest: { name: string; players: number } | null = null;
  for (const server of servers) {
    const link = links.get(server.id);
    const active = server.active ?? true;
    counts[fleetBucket(active, link?.status ?? "never-connected")] += 1;
    if (!active) continue;
    const players = link?.onlinePlayers ?? 0;
    playersOnline += players;
    if (link?.tps != null) {
      tpsSum += link.tps;
      tpsCount += 1;
    }
    if (players > 0 && (busiest === null || players > busiest.players))
      busiest = { name: server.name, players };
  }
  const total = servers.length;
  const countFor = (tab: FleetTab) => (tab === "all" ? total : counts[tab]);
  const activeFilter = filter && countFor(filter) > 0 ? filter : "all";
  const bucketFor = (server: T) =>
    fleetBucket(
      server.active ?? true,
      links.get(server.id)?.status ?? "never-connected",
    );
  const visible =
    activeFilter === "all"
      ? [...servers].sort(
          (a, b) =>
            FLEET_FILTER_ORDER.indexOf(bucketFor(a)) -
            FLEET_FILTER_ORDER.indexOf(bucketFor(b)),
        )
      : servers.filter((server) => bucketFor(server) === activeFilter);
  return {
    counts,
    total,
    activeFilter,
    visible,
    stats: {
      playersOnline,
      avgTps: tpsCount > 0 ? tpsSum / tpsCount : null,
      busiest,
    },
    filters: FLEET_TAB_ORDER.map((value) => ({
      value,
      label: filterLabels[value],
      count: countFor(value),
    })),
  };
}
