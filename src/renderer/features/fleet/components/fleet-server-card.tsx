import type { ServerLinkStatus } from "launcher/shared/core/server-links.ts";
import banner from "launcher/renderer/assets/mc-card-banner.webp";
import { FleetStat } from "launcher/renderer/features/fleet/components/fleet-stat.tsx";
import { LinkStatusBadge } from "launcher/renderer/features/fleet/components/link-status-badge.tsx";
import { relativeTime } from "launcher/renderer/features/fleet/utils/link-status.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

export function FleetServerCard({
  name,
  active,
  status,
  minecraftVersion,
  players,
  lastSeenAt,
  badge,
  label,
  disabled,
  onOpen,
}: {
  name: string;
  active: boolean;
  status: ServerLinkStatus;
  minecraftVersion: string | null;
  players: number | null;
  lastSeenAt: string | null;
  badge?: string;
  /** The card's accessible name: it is one button. */
  label: string;
  disabled: boolean;
  onOpen: () => void;
}) {
  const { t } = useLauncherIntl();
  const online = status === "online";
  return (
    <div className="animate-rise-in group relative">
      <button
        type="button"
        disabled={disabled}
        aria-label={label}
        onClick={onOpen}
        className="glass flex w-full flex-col overflow-hidden rounded-[28px] text-left"
      >
        <div className="relative h-24 w-full shrink-0 overflow-hidden">
          <img
            src={banner}
            alt=""
            className="h-full w-full object-cover transition-transform duration-[var(--motion-slow)] ease-[var(--ease-out)] group-hover:scale-[1.05]"
          />
          <div className="from-surface absolute inset-0 bg-gradient-to-t to-transparent to-60%" />
        </div>
        <div className="flex flex-1 flex-col gap-4 p-5 pt-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-base font-semibold">{name}</span>
              {!active && (
                <span className="text-status-offline shrink-0 text-[11px] font-medium">
                  {t("Shared.fleet.deactivated")}
                </span>
              )}
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {badge && (
                <span className="rounded-full bg-primary/10 px-2 py-1 text-xs text-primary">
                  {badge}
                </span>
              )}
              <LinkStatusBadge status={status} />
            </div>
          </div>
          <div className="border-border mt-auto grid grid-cols-3 gap-3 border-t pt-3 text-sm">
            <FleetStat label="Minecraft" value={minecraftVersion ?? "—"} />
            <FleetStat
              label={t("Shared.fleet.players")}
              value={online && players != null ? String(players) : "—"}
              online={online && !!players}
            />
            <FleetStat
              label={online ? t("Shared.fleet.since") : t("Shared.fleet.seen")}
              value={relativeTime(lastSeenAt, t) ?? t("Shared.fleet.never")}
            />
          </div>
        </div>
      </button>
    </div>
  );
}
