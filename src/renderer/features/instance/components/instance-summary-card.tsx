import type { InstanceSummary } from "launcher/shared/ipc.ts";
import { shortInstanceId } from "launcher/renderer/features/instance/utils/instance-labels.ts";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";

/** Where the launcher is about to connect and sign in: shown before anything is saved. */
export function InstanceSummaryCard({ summary }: { summary: InstanceSummary }) {
  const { t } = useLauncherIntl();
  const rows: { label: string; value: string; title?: string }[] = [
    { label: t("Instance.summary.panel"), value: summary.panelOrigin },
    ...(summary.apiOrigin === summary.panelOrigin
      ? []
      : [{ label: t("Instance.summary.api"), value: summary.apiOrigin }]),
    {
      label: t("Instance.summary.instanceId"),
      value: shortInstanceId(summary.instanceId),
      title: summary.instanceId,
    },
    {
      label: t("Instance.summary.pluginTargets"),
      value: String(summary.pluginTargets),
    },
    {
      label: t("Instance.summary.sharing"),
      value: summary.onlineSharing
        ? t("Instance.summary.sharingOffered")
        : t("Instance.summary.sharingNotOffered"),
    },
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
        {rows.map(({ label, value, title }) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-4"
          >
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd
              className="min-w-0 truncate text-right text-sm font-medium"
              title={title ?? value}
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
