import { isBoolean, isRecord, isString } from "launcher/shared/core/guards.ts";

export const BEDROCK_RUNTIME_STATES = [
  "active",
  "restart-pending",
  "degraded",
] as const;

/** What the `bedrock` module reports on the server while it runs. */
export interface BedrockRuntimeStatus {
  state: (typeof BEDROCK_RUNTIME_STATES)[number];
  geyserEnabled: boolean;
}

export type BedrockUnavailableCause =
  "plugin-update" | "version-unknown" | "no-set";

/** The engine's view of Bedrock Support for one server. */
export type BedrockPlanStatus =
  | { state: "off" }
  | { state: "unavailable"; reason: string; cause: BedrockUnavailableCause }
  | { state: "ready" };

export function isBedrockRuntimeStatus(
  value: unknown,
): value is BedrockRuntimeStatus {
  return (
    isRecord(value) &&
    (BEDROCK_RUNTIME_STATES as readonly unknown[]).includes(value.state) &&
    isBoolean(value.geyserEnabled)
  );
}

export function isBedrockPlanStatus(
  value: unknown,
): value is BedrockPlanStatus {
  if (!isRecord(value)) return false;
  if (value.state === "off" || value.state === "ready") return true;
  return (
    value.state === "unavailable" &&
    isString(value.reason) &&
    (["plugin-update", "version-unknown", "no-set"] as unknown[]).includes(
      value.cause,
    )
  );
}
