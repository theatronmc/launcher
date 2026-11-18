import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { Button } from "launcher/renderer/components/ui/button.tsx";
import { LocalServerGroup } from "launcher/renderer/features/local-server/components/local-server-group.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/**
 * This computer's servers while no account answers for the instance: signed out, or the instance
 * blocked or refused. Only what works from the server's own files is offered.
 */
export function LocalOnlyPage({
  servers,
  elsewhere,
  instanceLabel,
  reason,
  actionLabel,
  onAction,
  busy,
  invokeLocked,
  onOpen,
}: {
  servers: LocalServerView[];
  elsewhere: number;
  /** The active instance's name, null when none is saved. */
  instanceLabel: string | null;
  reason: string;
  actionLabel: string;
  onAction: () => void;
  busy: boolean;
  invokeLocked: InvokeLocked;
  onOpen: (runtimeId: string) => void;
}) {
  const { t } = useLauncherIntl();
  const own = servers.filter((local) => !local.earlier);
  const earlier = servers.filter((local) => local.earlier);
  return (
    <div className="space-y-6">
      <div role="status" className="rounded-[28px] bg-surface-raised p-5">
        <h1 className="text-lg font-semibold">
          {t("LocalGroups.localOnlyTitle")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground leading-relaxed">
          {reason}
        </p>
        <Button
          type="button"
          className="mt-4"
          disabled={busy}
          onClick={onAction}
        >
          {actionLabel}
        </Button>
      </div>
      {own.length > 0 && instanceLabel && (
        <LocalServerGroup
          title={t("LocalGroups.thisInstance", { label: instanceLabel })}
          servers={own}
          busy={busy}
          invokeLocked={invokeLocked}
          onOpen={onOpen}
        />
      )}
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
    </div>
  );
}
