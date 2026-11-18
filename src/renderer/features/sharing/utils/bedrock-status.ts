import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { Translate } from "launcher/shared/i18n/translator.ts";

export interface BedrockCardStatus {
  text: string;
  warning: boolean;
}

/**
 * The Bedrock card's one state line, from the engine's plan status, the local process and what the
 * `bedrock` module reports. Versions, the Set and the port stay in the web panel.
 */
export function bedrockCardStatus(
  server: Pick<LauncherServer, "bedrockSupport" | "link">,
  running: boolean,
  t: Translate,
): BedrockCardStatus | null {
  const restart = { text: t("Bedrock.restart"), warning: false };
  const { link } = server;
  const runtime =
    running && link?.status === "online" ? link.bedrockRuntime : null;
  // Switched off while Geyser still runs: the saved setting differs from what runs.
  if (!server.bedrockSupport) return runtime?.geyserEnabled ? restart : null;
  const plan = link?.bedrock;
  if (plan?.state === "unavailable") {
    if (plan.cause === "plugin-update")
      return { text: t("Bedrock.pluginUpdate"), warning: true };
    if (plan.cause === "version-unknown")
      return { text: t("Bedrock.afterFirstStart"), warning: false };
    return { text: t("Bedrock.unavailableHere"), warning: true };
  }
  if (!running) return { text: t("Bedrock.onWhenStarted"), warning: false };
  if (link?.status !== "online")
    return { text: t("Bedrock.waitingForServer"), warning: false };
  if (!runtime || runtime.state === "restart-pending") return restart;
  if (runtime.state === "degraded")
    return { text: t("Bedrock.degraded"), warning: true };
  return { text: t("Bedrock.active"), warning: false };
}
