import {
  isBedrockPlanStatus,
  isBedrockRuntimeStatus,
  type BedrockPlanStatus,
  type BedrockRuntimeStatus,
} from "launcher/shared/core/bedrock.ts";
import {
  isNullableNumber,
  isNullableString,
  isNumber,
  isRecord,
  isString,
  isStringRecord,
} from "launcher/shared/core/guards.ts";

/**
 * `never-connected` and `offline` are different states: the first means the server was never
 * installed, the second that an installed server lost its link.
 */
export type ServerLinkStatus = "online" | "offline" | "never-connected";

export const SERVER_LINK_STATUSES: readonly ServerLinkStatus[] = [
  "online",
  "offline",
  "never-connected",
];

export type ProviderResolutionState =
  "certified" | "unverified" | "incompatible" | "missing";

/** What the plugin reports about its runtime modules on the last heartbeat. */
export interface ModuleHealth {
  desired: number;
  loaded: string[];
  failed: Record<string, string>;
  quarantined: Record<string, string>;
  providers?: { state: ProviderResolutionState }[];
  bedrock?: BedrockRuntimeStatus;
}

export interface ServerLinkState {
  status: ServerLinkStatus;
  /** ISO-8601; `null` exactly when `status` is `never-connected`. */
  lastSeenAt: string | null;
  pluginVersion: string | null;
  minecraftVersion: string | null;
  /** Live count; `null` unless the server is online and has reported one. */
  onlinePlayers: number | null;
  tps: number | null;
  moduleHealth: ModuleHealth | null;
  bedrock?: BedrockPlanStatus;
}

/** One row of `GET /api/tenants/server-links`. */
export interface ServerLinkRow extends ServerLinkState {
  serverId: string;
  serverName: string;
}

export interface ServerLinkList {
  data: ServerLinkRow[];
}

function isModuleHealth(value: unknown): value is ModuleHealth {
  if (!isRecord(value)) return false;
  const providers = value.providers;
  const bedrock = value.bedrock;
  return (
    isNumber(value.desired) &&
    Array.isArray(value.loaded) &&
    value.loaded.every(isString) &&
    isStringRecord(value.failed) &&
    isStringRecord(value.quarantined) &&
    (providers === undefined ||
      (Array.isArray(providers) &&
        providers.every(
          (provider) => isRecord(provider) && isString(provider.state),
        ))) &&
    (bedrock === undefined || isBedrockRuntimeStatus(bedrock))
  );
}

export function isServerLinkRow(value: unknown): value is ServerLinkRow {
  return (
    isRecord(value) &&
    isString(value.serverId) &&
    isString(value.serverName) &&
    (SERVER_LINK_STATUSES as readonly unknown[]).includes(value.status) &&
    isNullableString(value.lastSeenAt) &&
    isNullableString(value.pluginVersion) &&
    isNullableString(value.minecraftVersion) &&
    isNullableNumber(value.onlinePlayers) &&
    isNullableNumber(value.tps) &&
    (value.moduleHealth === null || isModuleHealth(value.moduleHealth)) &&
    (value.bedrock === undefined || isBedrockPlanStatus(value.bedrock))
  );
}

export function isServerLinkList(value: unknown): value is ServerLinkList {
  return (
    isRecord(value) &&
    Array.isArray(value.data) &&
    value.data.every(isServerLinkRow)
  );
}
