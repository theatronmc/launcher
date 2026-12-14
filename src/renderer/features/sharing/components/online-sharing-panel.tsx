import { useState } from "react";
import { Globe } from "lucide-react";
import type {
  LocalServerView,
  SharingStopReason,
} from "launcher/shared/local-servers.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";
import { Switch } from "launcher/renderer/components/ui/switch.tsx";
import { AddressRow } from "launcher/renderer/features/sharing/components/address-row.tsx";
import { errorText } from "launcher/renderer/i18n/notice-error.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { useOptimisticSwitch } from "launcher/renderer/features/sharing/hooks/use-optimistic-switch.ts";
import type { InvokeUnlocked } from "launcher/renderer/types/launcher.ts";

const STOPPED: Record<SharingStopReason, MessageKey> = {
  taken_over: "Sharing.stopped.taken_over",
  signed_out: "Sharing.stopped.signed_out",
  other_instance: "Sharing.stopped.other_instance",
  not_allowed: "Sharing.stopped.not_allowed",
  address_in_use: "Sharing.stopped.address_in_use",
  bad_token: "Sharing.stopped.bad_token",
  server_stopped: "Sharing.stopped.server_stopped",
};

/** The one line under the switch, as a message key. */
function statusKey(local: LocalServerView): MessageKey | null {
  const { sharing } = local;
  if (!local.onlineSharing) return null;
  if (sharing.kind === "stopped") return STOPPED[sharing.reason];
  if (sharing.kind === "connecting") return "Sharing.connecting";
  if (sharing.kind === "reconnecting") return "Sharing.reconnecting";
  if (sharing.kind === "off") return STOPPED.server_stopped;
  return null;
}

/** The Online Sharing switch and the server's Public Address. */
export function OnlineSharingPanel({
  local,
  offered,
  invokeUnlocked,
}: {
  local: LocalServerView;
  /** Whether the active instance runs a relay; without one the switch stays off. */
  offered: boolean;
  invokeUnlocked: InvokeUnlocked;
}) {
  const { t } = useLauncherIntl();
  const { checked, waiting, setPending } = useOptimisticSwitch(
    local.onlineSharing,
  );
  const [error, setError] = useState<string | null>(null);
  const address =
    local.sharing.kind === "active" ? local.sharing.address : null;
  const bedrock =
    local.sharing.kind === "active" && local.sharing.bedrockPort !== undefined
      ? `${local.sharing.address}:${String(local.sharing.bedrockPort)}`
      : null;
  const statusMessage = offered ? statusKey(local) : "Sharing.notOffered";
  const status = statusMessage && t(statusMessage);
  const warning =
    local.sharing.kind === "stopped" &&
    local.sharing.reason !== "server_stopped";

  async function toggle(enabled: boolean) {
    setPending(enabled);
    setError(null);
    try {
      const result = await invokeUnlocked({
        kind: "setOnlineSharing",
        runtimeId: local.id,
        enabled,
      });
      if (!result.ok) throw new Error(result.message);
    } catch (failure) {
      setPending(null);
      setError(errorText(failure, t, "Sharing.toggleFailed"));
    }
  }

  return (
    <section
      aria-label={t("Sharing.title")}
      className="glass flex flex-col gap-4 rounded-[28px] p-5"
    >
      <div className="flex items-center gap-4">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
          <Globe aria-hidden="true" className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold">{t("Sharing.title")}</h3>
          <p className="text-sm text-muted-foreground">
            {local.serverId || !offered
              ? t("Sharing.blurb")
              : t("Sharing.afterInstall")}
          </p>
        </div>
        <Switch
          size="lg"
          aria-label={t("Sharing.title")}
          checked={offered && checked}
          disabled={!offered || !local.serverId || waiting}
          onCheckedChange={(enabled) => void toggle(enabled)}
        />
      </div>
      {address && <AddressRow edition="Java" value={address} />}
      {bedrock && <AddressRow edition="Bedrock" value={bedrock} />}
      {status && (
        <p
          role="status"
          className={`text-sm ${warning ? "text-status-warning" : "text-muted-foreground"}`}
        >
          {status}
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-status-warning">
          {error}
        </p>
      )}
    </section>
  );
}
