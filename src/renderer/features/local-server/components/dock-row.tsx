import { CircleAlert, LoaderCircle, Server, X } from "lucide-react";
import type {
  LocalPhase,
  LocalServerView,
} from "launcher/shared/local-servers.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

const PHASE_LABELS: Record<LocalPhase, MessageKey> = {
  admitting: "Dock.phase.admitting",
  downloading: "Dock.phase.downloading",
  preparing: "Dock.phase.preparing",
  starting: "Dock.phase.starting",
  linking: "Dock.phase.linking",
  provisioning: "Dock.phase.provisioning",
  restarting: "Dock.phase.restarting",
  ready: "Dock.phase.ready",
  stopped: "Dock.phase.stopped",
  stopping: "Dock.phase.stopping",
  failed: "Dock.phase.failed",
};

/** One local server's installation or activity, with the actions its state allows. */
export function DockRow({
  local,
  commandBusy,
  invokeLocked,
  onConsole,
  onLogs,
  onDismiss,
}: {
  local: LocalServerView;
  commandBusy: boolean;
  invokeLocked: InvokeLocked;
  onConsole: () => void;
  onLogs: () => void;
  onDismiss: () => void;
}) {
  const { t } = useLauncherIntl();
  const phase = t(PHASE_LABELS[local.phase]);
  const progress =
    local.phase !== "downloading" || local.progress === null
      ? undefined
      : Math.max(0, Math.min(100, local.progress));
  const Icon =
    local.phase === "failed" ? CircleAlert : local.busy ? LoaderCircle : Server;
  return (
    <div className="px-4 py-3" aria-label={local.name}>
      <div className="flex items-center gap-3">
        <Icon
          aria-hidden="true"
          className={`size-5 shrink-0 ${local.busy ? "animate-spin text-primary" : local.phase === "failed" ? "text-status-warning" : "text-muted-foreground"}`}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{local.name}</p>
          <p role="status" className="text-xs text-muted-foreground">
            {local.busy && progress !== undefined
              ? t("Dock.progress", { phase, percent: progress })
              : phase}
          </p>
        </div>
        <Button
          size="sm"
          variant="ghost"
          disabled={commandBusy}
          onClick={onConsole}
        >
          {t("Dock.console")}
        </Button>
        {!local.busy && !local.running && (
          <Button
            size="sm"
            variant="secondary"
            disabled={commandBusy}
            onClick={() =>
              void invokeLocked({ kind: "resumeLocal", runtimeId: local.id })
            }
          >
            {local.complete ? t("Dock.start") : t("Dock.retry")}
          </Button>
        )}
        {local.running && !local.busy && (
          <Button
            size="sm"
            variant="secondary"
            disabled={commandBusy}
            onClick={() =>
              void invokeLocked({ kind: "restartLocal", runtimeId: local.id })
            }
          >
            {t("Dock.restart")}
          </Button>
        )}
        {(local.busy || local.running) && (
          <Button
            size="sm"
            variant="ghost"
            disabled={commandBusy}
            onClick={() =>
              void invokeLocked({ kind: "stopLocal", runtimeId: local.id })
            }
          >
            {t("Dock.stop")}
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t("Dock.closeAria", { name: local.name })}
          title={t("Dock.close")}
          className="text-muted-foreground hover:text-foreground"
          onClick={onDismiss}
        >
          <X aria-hidden />
        </Button>
      </div>
      {local.busy && (
        <div
          role="progressbar"
          aria-label={`${local.name}: ${phase}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
          className="mt-3 h-1 overflow-hidden rounded-full bg-surface-raised"
        >
          <div
            className={`h-full rounded-full bg-primary transition-[width] ${progress === undefined ? "w-full animate-pulse" : ""}`}
            style={
              progress === undefined
                ? undefined
                : { width: `${String(progress)}%` }
            }
          />
        </div>
      )}
      {local.message && (
        <div className="mt-2 flex items-start justify-between gap-2">
          <p className="break-words text-xs text-status-warning">
            {local.message}
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="shrink-0"
            onClick={onLogs}
          >
            {t("Dock.openLog")}
          </Button>
        </div>
      )}
    </div>
  );
}
