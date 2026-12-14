import type { ServerLinkStatus } from "launcher/shared/core/server-links.ts";
import type { MessageKey, Translate } from "launcher/shared/i18n/translator.ts";

export const LINK_STATUS_MESSAGE: Record<ServerLinkStatus, MessageKey> = {
  online: "Shared.linkStatus.online",
  offline: "Shared.linkStatus.offline",
  "never-connected": "Shared.linkStatus.neverConnected",
};

/**
 * "2 min ago": what a heartbeat is read for is whether it is current, and a duration answers that
 * without arithmetic.
 */
export function relativeTime(
  iso: string | null,
  t: Translate,
  now = Date.now(),
): string | null {
  if (!iso) return null;
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return null;

  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return t("Shared.linkStatus.justNow");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60)
    return t("Shared.linkStatus.minutesAgo", { count: minutes });
  const hours = Math.round(minutes / 60);
  if (hours < 24) return t("Shared.linkStatus.hoursAgo", { count: hours });
  return t("Shared.linkStatus.daysAgo", { count: Math.round(hours / 24) });
}
