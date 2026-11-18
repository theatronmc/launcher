import { RefreshCw } from "lucide-react";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { SegmentedTabs } from "launcher/renderer/components/ui/segmented-tabs.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { FleetTab } from "launcher/renderer/features/fleet/utils/fleet-model.ts";

export function FleetToolbar({
  total,
  online,
  filters,
  value,
  onValueChange,
  onRefresh,
  refreshing,
}: {
  total: number;
  online: number;
  filters: readonly { value: FleetTab; label: string; count: number }[];
  value: FleetTab;
  onValueChange: (value: FleetTab) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const { t } = useLauncherIntl();
  return (
    <div className="flex flex-col flex-wrap items-start gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <h2 className="text-2xl font-semibold tracking-tight">
          {t("Shared.fleet.title")}
        </h2>
        <p className="text-muted-foreground mt-1 text-sm">
          {t("Shared.fleet.serverCount", { count: total })}
          {online > 0 && (
            <>
              {" "}
              ·{" "}
              <span className="text-status-online">
                {t("Shared.fleet.onlineCount", { count: online })}
              </span>
            </>
          )}
        </p>
      </div>
      <div className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0">
        <SegmentedTabs
          value={value}
          onValueChange={(next) => {
            const option = filters.find((item) => item.value === next);
            if (option) onValueChange(option.value);
          }}
          tabs={filters.map((item) => ({
            value: item.value,
            disabled: item.count === 0,
            label: (
              <>
                {item.label}
                <span className="font-mono text-[11px] opacity-70">
                  {item.count}
                </span>
              </>
            ),
          }))}
        />
        <Button
          variant="ghost"
          size="icon"
          onClick={onRefresh}
          aria-label={t("Shared.fleet.refresh")}
          title={t("Shared.fleet.refresh")}
        >
          <RefreshCw className={refreshing ? "animate-spin" : undefined} />
        </Button>
      </div>
    </div>
  );
}
