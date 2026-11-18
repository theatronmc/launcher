import {
  isBoolean,
  isNullableString,
  isRecord,
  isString,
} from "launcher/shared/core/guards.ts";

/** The authenticated account, from the engine's `GET /auth/me`. */
export interface AuthUser {
  id: string;
  email: string;
  role: string;
}

/** The token pair the engine's login and refresh endpoints return. */
export interface Session {
  accessToken: string;
  refreshToken: string;
}

/** A workspace the signed-in account belongs to. */
export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  /** The account's role in this workspace, or `null` when it holds no membership. */
  role: string | null;
  active: boolean;
  /** ISO-8601. */
  createdAt: string;
}

/** `GET /api/tenants`. */
export interface TenantPage {
  items: TenantSummary[];
  total: number;
  limit: number;
  offset: number;
}

export function isAuthUser(value: unknown): value is AuthUser {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.email) &&
    isString(value.role)
  );
}

export function isSession(value: unknown): value is Session {
  return (
    isRecord(value) &&
    isString(value.accessToken) &&
    isString(value.refreshToken)
  );
}

export function isTenantSummary(value: unknown): value is TenantSummary {
  return (
    isRecord(value) &&
    isString(value.id) &&
    isString(value.name) &&
    isString(value.slug) &&
    isNullableString(value.role) &&
    isBoolean(value.active) &&
    isString(value.createdAt)
  );
}
