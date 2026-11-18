import { useState, type ReactNode } from "react";
import type { LauncherState } from "launcher/shared/ipc.ts";
import { isTenantAdmin } from "launcher/shared/tenant-role.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { FleetDashboard } from "launcher/renderer/features/fleet/components/fleet-dashboard.tsx";
import { FleetServerCard } from "launcher/renderer/features/fleet/components/fleet-server-card.tsx";
import { FleetToolbar } from "launcher/renderer/features/fleet/components/fleet-toolbar.tsx";
import { NewServerCard } from "launcher/renderer/features/fleet/components/new-server-card.tsx";
import { fleetFilterLabels } from "launcher/renderer/features/fleet/utils/fleet-labels.ts";
import {
  deriveFleetView,
  type FleetTab,
} from "launcher/renderer/features/fleet/utils/fleet-model.ts";
import { overlayLocalRuntime } from "launcher/renderer/features/fleet/utils/fleet-servers.ts";
import { fleetStatItems } from "launcher/renderer/features/fleet/utils/fleet-stats.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

export function FleetPage({
  state,
  busy,
  refreshing,
  invokeLocked,
  openLocal,
  openCreate,
  footer,
}: {
  state: LauncherState;
  busy: boolean;
  refreshing: boolean;
  invokeLocked: InvokeLocked;
  openLocal: (runtimeId: string) => void;
  openCreate: () => void;
  footer: ReactNode;
}) {
  const { t } = useLauncherIntl();
  const [filter, setFilter] = useState<FleetTab | null>(null);
  const tenant = state.tenants.find((row) => row.id === state.selectedTenantId);
  const servers = overlayLocalRuntime(state.servers, state.localServers);
  const fleet = deriveFleetView(
    servers,
    new Map(
      servers.flatMap((server) =>
        server.link ? [[server.id, server.link] as const] : [],
      ),
    ),
    filter,
    fleetFilterLabels(t),
  );
  return (
    <FleetDashboard
      stats={fleetStatItems(fleet.stats, fleet.counts.online, fleet.total, t)}
      toolbar={
        <FleetToolbar
          total={fleet.total}
          online={fleet.counts.online}
          filters={fleet.filters}
          value={fleet.activeFilter}
          onValueChange={setFilter}
          onRefresh={() => void invokeLocked({ kind: "state" })}
          refreshing={refreshing}
        />
      }
    >
      {!tenant && (
        <div className="p-6 text-center space-y-4">
          <h2 className="text-lg font-semibold">
            {t("Fleet.noWorkspaceTitle")}
          </h2>
          <p className="text-muted-foreground">{t("Fleet.noWorkspaceBody")}</p>
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void invokeLocked({ kind: "openWebsite", page: "servers" })
            }
          >
            {t("Fleet.openTheatron")}
          </Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {fleet.visible.map((server) => {
          const local = state.localServers.find(
            (runtime) => runtime.serverId === server.id,
          );
          return (
            <FleetServerCard
              key={server.id}
              name={server.name}
              badge={local ? t("Fleet.onThisPc") : undefined}
              active={server.active}
              status={server.link?.status ?? "never-connected"}
              minecraftVersion={
                server.link?.minecraftVersion ?? server.minecraftVersion
              }
              players={server.link?.onlinePlayers ?? null}
              lastSeenAt={server.link?.lastSeenAt ?? null}
              label={
                local
                  ? t("Fleet.manageLocal", { name: server.name })
                  : t("Fleet.openInTheatron", { name: server.name })
              }
              disabled={busy}
              onOpen={() => {
                if (local) openLocal(local.id);
                else
                  void invokeLocked({
                    kind: "openServer",
                    serverId: server.id,
                  });
              }}
            />
          );
        })}
        {isTenantAdmin(tenant) && (
          <NewServerCard
            label={t("Fleet.newServer")}
            disabled={busy || state.connection !== "connected"}
            onClick={() => {
              void invokeLocked({ kind: "localOptions" }).then((result) => {
                if (result?.ok) openCreate();
              });
            }}
          />
        )}
      </div>
      {footer}
    </FleetDashboard>
  );
}
