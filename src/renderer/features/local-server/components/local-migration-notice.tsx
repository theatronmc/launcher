import type { LocalNotice } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

export function LocalMigrationNotice({
  notice,
  busy,
  invokeLocked,
}: {
  notice: LocalNotice;
  busy: boolean;
  invokeLocked: InvokeLocked;
}) {
  const { t } = useLauncherIntl();
  return (
    <div
      role="status"
      className="flex items-start justify-between gap-4 rounded-[28px] bg-surface-raised p-4 text-sm"
    >
      <p className="break-words">
        {t("LocalGroups.migrated", { count: notice.count, host: notice.host })}
      </p>
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0"
        disabled={busy}
        onClick={() => void invokeLocked({ kind: "dismissLocalNotice" })}
      >
        {t("LocalGroups.dismiss")}
      </Button>
    </div>
  );
}
