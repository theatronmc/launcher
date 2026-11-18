import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { LocalServerGroup } from "launcher/renderer/features/local-server/components/local-server-group.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** The servers that are not this instance's: an earlier launcher's, and how many sit under others. */
export function OtherLocalServers({
  earlier,
  elsewhere,
  busy,
  invokeLocked,
  onOpen,
}: {
  earlier: LocalServerView[];
  elsewhere: number;
  busy: boolean;
  invokeLocked: InvokeLocked;
  onOpen: (runtimeId: string) => void;
}) {
  const { t } = useLauncherIntl();
  return (
    <>
      {earlier.length > 0 && (
        <LocalServerGroup
          title={t("LocalGroups.earlierTitle")}
          note={t("LocalGroups.earlierNote")}
          servers={earlier}
          busy={busy}
          invokeLocked={invokeLocked}
          onOpen={onOpen}
        />
      )}
      {elsewhere > 0 && (
        <p className="text-sm text-muted-foreground">
          {t("LocalGroups.elsewhere", { count: elsewhere })}
        </p>
      )}
    </>
  );
}
