import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** The way to this computer's servers from a screen that needs no sign-in to reach them. */
export function LocalServersNotice({
  servers,
  disabled,
  onManage,
}: {
  servers: LocalServerView[];
  disabled: boolean;
  onManage: () => void;
}) {
  const { t } = useLauncherIntl();
  const running = servers.filter((local) => local.running || local.busy);
  return (
    <div className="flex items-center justify-between gap-3 rounded-[20px] bg-surface px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">
          {t("LocalGroups.onThisComputer", { count: servers.length })}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">
          {running.length > 0
            ? t("LocalGroups.running", { count: running.length })
            : t("LocalGroups.withoutSignIn")}
        </p>
      </div>
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={disabled}
        onClick={onManage}
      >
        {t("LocalGroups.manage")}
      </Button>
    </div>
  );
}
