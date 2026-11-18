import {
  isBoolean,
  isNullableString,
  isRecord,
  isString,
} from "launcher/shared/core/guards.ts";

/** The fields of a server the launcher reads from `GET /api/tenants/servers`. */
export interface ServerSummary {
  id: string;
  name: string;
  /** What the plugin reported when it first linked; `null` until then. */
  minecraftVersion: string | null;
  active: boolean;
  /** ISO-8601. */
  updatedAt: string;
  bedrockSupport: boolean;
}

export function isServerSummary(value: unknown): value is ServerSummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isNullableString(value.minecraftVersion) &&
    isBoolean(value.active) &&
    isString(value.updatedAt) &&
    isBoolean(value.bedrockSupport)
  );
}
