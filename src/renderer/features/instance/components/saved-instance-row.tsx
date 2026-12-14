import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { InstanceProfileView } from "launcher/shared/ipc.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { statusKey } from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/**
 * One saved instance: its address and status, a way to use it (or check it again when it is the
 * active one) and to remove it, which signs out of it on this computer.
 */
export function SavedInstanceRow({
  profile,
  active,
  busy,
  invokeLocked,
  onUsed,
}: {
  profile: InstanceProfileView;
  active: boolean;
  busy: boolean;
  invokeLocked: InvokeLocked;
  onUsed: () => void;
}) {
  const { t } = useLauncherIntl();
  const [confirming, setConfirming] = useState(false);
  const ready = profile.status === "ready";
  return (
    <li className="rounded-[20px] bg-surface-raised p-4">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium" title={profile.panelOrigin}>
            {profile.label}
          </p>
          <p
            className={`text-xs ${ready ? "text-muted-foreground" : "text-status-warning"}`}
          >
            {active
              ? `${t("Instance.switcher.active")} · ${t(statusKey(profile.status))}`
              : t(statusKey(profile.status))}
          </p>
        </div>
        {(!active || !ready) && (
          <Button
            type="button"
            size="sm"
            variant={active ? "outline" : "secondary"}
            disabled={busy}
            onClick={() =>
              void invokeLocked({
                kind: "selectProfile",
                profileId: profile.id,
              }).then((result) => {
                if (result?.ok) onUsed();
              })
            }
          >
            {active ? t("Instance.switcher.retry") : t("Instance.switcher.use")}
          </Button>
        )}
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label={t("Instance.switcher.remove", { label: profile.label })}
          title={t("Instance.switcher.remove", { label: profile.label })}
          disabled={busy}
          onClick={() => {
            setConfirming((open) => !open);
          }}
        >
          <Trash2 aria-hidden />
        </Button>
      </div>
      {profile.message && (
        <p className="mt-2 text-sm text-muted-foreground">{profile.message}</p>
      )}
      {confirming && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="mt-3 w-full"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            void invokeLocked({ kind: "removeProfile", profileId: profile.id });
          }}
        >
          {t("Instance.switcher.confirmRemove")}
        </Button>
      )}
    </li>
  );
}
