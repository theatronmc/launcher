import type { ReactNode } from "react";
import {
  Activity,
  Cpu,
  Download,
  ExternalLink,
  Gamepad2,
  Play,
  Power,
  RotateCw,
} from "lucide-react";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { StatDashboard } from "launcher/renderer/components/stat-dashboard.tsx";
import { LocalAddressCard } from "launcher/renderer/features/local-server/components/local-address-card.tsx";
import { LocalConsolePanel } from "launcher/renderer/features/local-server/components/local-console-panel.tsx";
import { LocalSettingsPanel } from "launcher/renderer/features/local-server/components/local-settings-panel.tsx";
import { localStatusKey } from "launcher/renderer/features/local-server/utils/local-status.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type {
  InvokeLocked,
  InvokeUnlocked,
} from "launcher/renderer/types/launcher.ts";

export function LocalServerPage({
  local,
  server,
  lines,
  busy,
  invokeLocked,
  invokeUnlocked,
  onLogs,
  sharing,
  instanceActions,
}: {
  local: LocalServerView;
  /** The engine's server behind it, from the fleet: Bedrock Support lives there. */
  server: LauncherServer | undefined;
  lines: string[];
  busy: boolean;
  invokeLocked: InvokeLocked;
  /** Reads and writes that must not take the foreground busy lock (filesystem, settings). */
  invokeUnlocked: InvokeUnlocked;
  onLogs: () => void;
  /** The panels for letting players in, shown between the stats and the console. */
  sharing: ReactNode;
  /**
   * Whether actions that go through the instance (start, the web panel) are offered: not while
   * signed out, nor for an earlier launcher's server.
   */
  instanceActions: boolean;
}) {
  const { t, locale } = useLauncherIntl();
  const { serverId } = local;
  const address = local.lanAddress ?? local.address;
  const status = t(localStatusKey(local));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{local.name}</h1>
          <p className="mt-1 text-sm text-primary">
            {t("LocalServer.managedOnThisPc")}
          </p>
          {!instanceActions && (
            <p className="mt-1 text-sm text-muted-foreground">
              {local.earlier
                ? t("LocalServer.earlierNote")
                : t("LocalServer.localOnlyNote")}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {instanceActions && serverId && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void invokeLocked({ kind: "openServer", serverId })
              }
            >
              <ExternalLink aria-hidden />
              {t("LocalServer.openWebPanel")}
            </Button>
          )}
          {/* Start, restart and stop are round icon buttons in their action's colour; an
              unfinished installation says so in words. */}
          {instanceActions &&
            !local.running &&
            !local.busy &&
            (local.complete ? (
              <Button
                variant="secondary"
                size="icon"
                className="bg-primary/15 text-primary hover:bg-primary/25"
                aria-label={t("LocalServer.start")}
                title={t("LocalServer.start")}
                disabled={busy}
                onClick={() =>
                  void invokeLocked({
                    kind: "resumeLocal",
                    runtimeId: local.id,
                  })
                }
              >
                <Play aria-hidden />
              </Button>
            ) : (
              <Button
                disabled={busy}
                onClick={() =>
                  void invokeLocked({
                    kind: "resumeLocal",
                    runtimeId: local.id,
                  })
                }
              >
                <Download aria-hidden />
                {t("LocalServer.resumeInstall")}
              </Button>
            ))}
          {instanceActions && local.running && !local.busy && (
            <Button
              variant="secondary"
              size="icon"
              className="bg-status-warning/15 text-status-warning hover:bg-status-warning/25"
              aria-label={t("LocalServer.restart")}
              title={t("LocalServer.restart")}
              disabled={busy}
              onClick={() =>
                void invokeLocked({ kind: "restartLocal", runtimeId: local.id })
              }
            >
              <RotateCw aria-hidden />
            </Button>
          )}
          {(local.running || local.busy) && (
            <Button
              variant="secondary"
              size="icon"
              className="bg-destructive/15 text-destructive hover:bg-destructive/25"
              aria-label={t("LocalServer.stop")}
              title={t("LocalServer.stop")}
              disabled={busy || local.busy}
              onClick={() =>
                void invokeLocked({ kind: "stopLocal", runtimeId: local.id })
              }
            >
              <Power aria-hidden />
            </Button>
          )}
        </div>
      </div>
      {local.message && (
        <div
          role="alert"
          className="flex items-start justify-between gap-4 rounded-[28px] bg-surface-raised p-4 text-sm text-status-warning"
        >
          <p className="break-words">{local.message}</p>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            onClick={onLogs}
          >
            {t("LocalServer.openLog")}
          </Button>
        </div>
      )}
      {local.pluginNotice && (
        <p
          role="status"
          className="break-words rounded-[28px] bg-surface-raised p-4 text-sm text-muted-foreground"
        >
          {local.pluginNotice}
        </p>
      )}
      <StatDashboard
        stats={[
          {
            icon: Activity,
            label: t("LocalServer.statStatus"),
            value: status,
            className: "rounded-[28px]",
          },
          {
            icon: Gamepad2,
            label: "Minecraft",
            value: local.minecraftVersion,
            className: "rounded-[28px]",
          },
          {
            icon: Cpu,
            label: t("LocalServer.statRam"),
            value: t("LocalServer.ramValue", {
              gb: new Intl.NumberFormat(locale, {
                maximumFractionDigits: 2,
              }).format(local.ramMb / 1024),
            }),
            className: "rounded-[28px]",
          },
        ]}
      >
        <LocalAddressCard
          address={address}
          bedrock={!!server?.bedrockSupport}
        />
        <LocalSettingsPanel local={local} invokeUnlocked={invokeUnlocked} />
      </StatDashboard>
      {sharing}
      <LocalConsolePanel
        local={local}
        lines={lines}
        busy={busy}
        invokeLocked={invokeLocked}
      />
    </div>
  );
}
