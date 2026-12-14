import { describe, expect, test } from "bun:test";
import {
  deriveFleetView,
  type FleetMetrics,
  type FleetTab,
} from "launcher/renderer/features/fleet/utils/fleet-model.ts";

const labels: Record<FleetTab, string> = {
  all: "All",
  online: "Online",
  offline: "Offline",
  "never-connected": "Never connected",
  deactivated: "Deactivated",
};

const servers = [
  { id: "a", name: "Alpha", active: true },
  { id: "b", name: "Bravo", active: true },
  { id: "c", name: "Charlie", active: false },
  { id: "d", name: "Delta", active: true },
];
const links = new Map<string, FleetMetrics>([
  ["a", { status: "offline", onlinePlayers: null, tps: null }],
  ["b", { status: "online", onlinePlayers: 4, tps: 20 }],
  ["c", { status: "online", onlinePlayers: 9, tps: 10 }],
]);

describe("deriveFleetView", () => {
  const view = deriveFleetView(servers, links, null, labels);

  test("buckets servers, a deactivated one apart from its link", () => {
    expect(view.counts).toEqual({
      online: 1,
      offline: 1,
      deactivated: 1,
      "never-connected": 1,
    });
  });

  test("a deactivated server adds no live metrics", () => {
    expect(view.stats).toEqual({
      playersOnline: 4,
      avgTps: 20,
      busiest: { name: "Bravo", players: 4 },
    });
  });

  test("lists online first, then offline, deactivated and never connected", () => {
    expect(view.visible.map((server) => server.id)).toEqual([
      "b",
      "a",
      "c",
      "d",
    ]);
  });

  test("filters to one bucket, and falls back to all when it is empty", () => {
    const offline = deriveFleetView(servers, links, "offline", labels);
    expect(offline.visible.map((server) => server.id)).toEqual(["a"]);
    const none = deriveFleetView([servers[0]], links, "online", labels);
    expect(none.activeFilter).toBe("all");
  });

  test("labels every tab with its count", () => {
    expect(view.filters).toContainEqual({
      value: "all",
      label: "All",
      count: 4,
    });
  });
});
