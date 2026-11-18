import type { InstanceSummary } from "launcher/shared/ipc.ts";
import { shortInstanceId } from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** Where the launcher is about to connect and sign in: shown before anything is saved. */
export function InstanceSummaryCard({ summary }: { summary: InstanceSummary }) {
  const { t } = useLauncherIntl();
  const rows: [string, string][] = [
    [t("Instance.summary.panel"), summary.panelOrigin],
    ...(summary.apiOrigin === summary.panelOrigin
      ? []
      : [[t("Instance.summary.api"), summary.apiOrigin] as [string, string]]),
    [t("Instance.summary.instanceId"), shortInstanceId(summary.instanceId)],
    [t("Instance.summary.pluginTargets"), String(summary.pluginTargets)],
    [
      t("Instance.summary.sharing"),
      summary.onlineSharing
        ? t("Instance.summary.sharingOffered")
        : t("Instance.summary.sharingNotOffered"),
    ],
  ];
  return (
    <section
      aria-label={t("Instance.summary.title")}
      className="rounded-[28px] bg-surface p-6"
    >
      <h3 className="text-sm font-medium text-muted-foreground">
        {t("Instance.summary.title")}
      </h3>
      <dl className="mt-4 space-y-3">
        {rows.map(([label, value]) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-4"
          >
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd
              className="min-w-0 truncate text-right text-sm font-medium"
              title={
                label === t("Instance.summary.instanceId")
                  ? summary.instanceId
                  : value
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
