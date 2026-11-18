import { Activity, Flame, Server, Users } from "lucide-react";
import type { Translate } from "launcher/shared/i18n/translator.ts";
import type { StatItem } from "launcher/renderer/types/stat-item.ts";

export function fleetStatItems(
  stats: {
    playersOnline: number;
    avgTps: number | null;
    busiest: { players: number; name: string } | null;
  },
  online: number,
  total: number,
  t: Translate,
): StatItem[] {
  return [
    {
      icon: Users,
      label: t("Shared.fleet.playersOnline"),
      value: String(stats.playersOnline),
    },
    {
      icon: Server,
      label: t("Shared.fleet.serverOnline"),
      value: `${String(online)}/${String(total)}`,
    },
    {
      icon: Activity,
      label: t("Shared.fleet.averageTps"),
      value: stats.avgTps != null ? stats.avgTps.toFixed(1) : "—",
    },
    {
      icon: Flame,
      label: t("Shared.fleet.busiest"),
      value: stats.busiest ? String(stats.busiest.players) : "—",
      sub: stats.busiest?.name,
    },
  ];
}
