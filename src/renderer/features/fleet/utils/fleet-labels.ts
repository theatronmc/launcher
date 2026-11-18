import type { Translate } from "launcher/shared/i18n/translator.ts";
import type { FleetTab } from "launcher/renderer/features/fleet/utils/fleet-model.ts";
import { LINK_STATUS_MESSAGE } from "launcher/renderer/features/fleet/utils/link-status.ts";

export function fleetFilterLabels(t: Translate): Record<FleetTab, string> {
  return {
    all: t("Shared.fleet.filterAll"),
    online: t(LINK_STATUS_MESSAGE.online),
    offline: t(LINK_STATUS_MESSAGE.offline),
    "never-connected": t(LINK_STATUS_MESSAGE["never-connected"]),
    deactivated: t("Shared.fleet.filterDeactivated"),
  };
}
