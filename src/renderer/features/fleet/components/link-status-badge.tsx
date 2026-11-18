import type { ServerLinkStatus } from "launcher/shared/core/server-links.ts";
import { LinkStatusDot } from "launcher/renderer/features/fleet/components/link-status-dot.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import { LINK_STATUS_MESSAGE } from "launcher/renderer/features/fleet/utils/link-status.ts";
import { cn } from "launcher/renderer/lib/cn.ts";

const TEXT: Record<ServerLinkStatus, string> = {
  online: "text-status-online",
  offline: "text-status-offline",
  "never-connected": "text-status-pending",
};

/** The three states are never collapsed: `never-connected` is neutral, not a warning. */
export function LinkStatusBadge({ status }: { status: ServerLinkStatus }) {
  const { t } = useLauncherIntl();
  return (
    <span
      className={cn(
        "bg-surface-raised inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-medium",
        TEXT[status],
      )}
      data-testid={`link-status-${status}`}
    >
      <LinkStatusDot status={status} />
      {t(LINK_STATUS_MESSAGE[status])}
    </span>
  );
}
