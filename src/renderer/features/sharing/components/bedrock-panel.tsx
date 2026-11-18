import { useState } from "react";
import { Smartphone } from "lucide-react";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { Switch } from "launcher/renderer/components/ui/switch.tsx";
import { bedrockCardStatus } from "launcher/renderer/features/sharing/utils/bedrock-status.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { Invoke } from "launcher/renderer/types/launcher.ts";

/**
 * Bedrock Support on a launcher-managed server: the engine's server setting, the same one the web
 * panel edits, so the two stay in sync. It applies at the next restart.
 */
export function BedrockPanel({
  local,
  server,
  canEdit,
  offline,
  invoke,
}: {
  local: LocalServerView;
  /** The engine's server behind this local one; absent before the first installation completes. */
  server: LauncherServer | undefined;
  /** Tenant admin or better. */
  canEdit: boolean;
  /** Theatron unreachable: the fleet may be missing or stale. */
  offline: boolean;
  invoke: Invoke;
}) {
  const { t } = useLauncherIntl();
  // The switch shows what was asked for until the engine's value catches up.
  const [pending, setPending] = useState<boolean | null>(null);
  const [changed, setChanged] = useState(false);
  const saved = server?.bedrockSupport ?? false;
  if (pending !== null && pending === saved) setPending(null);
  const checked = pending ?? saved;
  const status = server ? bedrockCardStatus(server, local.running, t) : null;

  async function toggle(enabled: boolean) {
    if (!server) return;
    setPending(enabled);
    const result = await invoke({
      kind: "setBedrockSupport",
      serverId: server.id,
      enabled,
    });
    if (!result?.ok) setPending(null);
    else setChanged(true);
  }

  // Why the switch is locked. A server id without a fleet row means Theatron is unreachable or the
  // account lost access to it.
  const reason = !local.serverId
    ? t("Bedrock.afterInstall")
    : offline
      ? t("Bedrock.theatronOffline")
      : !server
        ? t("Bedrock.noAccess")
        : !canEdit
          ? t("Bedrock.adminOnly")
          : null;

  return (
    <section
      aria-label={t("Bedrock.title")}
      className="glass flex flex-col gap-4 rounded-[28px] p-5"
    >
      <div className="flex items-center gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Smartphone aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{t("Bedrock.title")}</h3>
          <p className="text-sm text-muted-foreground">
            {reason ?? t("Bedrock.blurb")}
          </p>
        </div>
        <Switch
          size="lg"
          aria-label={t("Bedrock.title")}
          checked={checked}
          disabled={!!reason || pending !== null}
          onCheckedChange={(enabled) => void toggle(enabled)}
        />
      </div>
      {status && (
        <p
          role="status"
          className={`text-sm ${status.warning ? "text-status-warning" : "text-muted-foreground"}`}
        >
          {status.text}
        </p>
      )}
      {changed && local.running && !local.busy && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-background/60 p-4">
          <span className="text-sm">{t("Bedrock.appliesAtRestart")}</span>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setChanged(false);
              void invoke({ kind: "restartLocal", runtimeId: local.id });
            }}
          >
            {t("Bedrock.restartButton")}
          </Button>
        </div>
      )}
      {saved && !local.onlineSharing && (
        <p className="text-sm text-muted-foreground">
          {t("Bedrock.needsSharing")}
        </p>
      )}
    </section>
  );
}
