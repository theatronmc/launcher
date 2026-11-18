import { join } from "node:path";
import type { AuthUser, TenantSummary } from "launcher/shared/core/auth.ts";
import { isBoolean, isRecord, isString } from "launcher/shared/core/guards.ts";
import { secretFile } from "launcher/main/platform/secret-file.ts";

export interface SavedSession {
  refreshToken: string;
  tenantId: string | null;
  authority?: { user: AuthUser; tenants: TenantSummary[] };
  /** The account's Interface Language as last known, so an offline start still speaks it. */
  locale?: string | null;
}

export interface SessionStore {
  read(): Promise<SavedSession | null>;
  write(value: SavedSession): Promise<void>;
  clear(): Promise<void>;
}

const TENANT_ROLES = ["OWNER", "ADMIN", "MEMBER"];

function validAuthority(authority: unknown): boolean {
  if (!isRecord(authority)) return false;
  const { user, tenants } = authority;
  return (
    isRecord(user) &&
    isString(user.id) &&
    isString(user.email) &&
    isString(user.role) &&
    Array.isArray(tenants) &&
    tenants.every(
      (tenant: unknown) =>
        isRecord(tenant) &&
        isString(tenant.id) &&
        isString(tenant.name) &&
        isBoolean(tenant.active) &&
        isString(tenant.role) &&
        TENANT_ROLES.includes(tenant.role),
    )
  );
}

/** Refresh credentials and last verified account authority, encrypted by the OS. */
export function sessionStore(directory: string): SessionStore {
  const file = secretFile(join(directory, "session.enc"));
  return {
    async read() {
      const text = await file.read();
      if (text === null) return null;
      const value = JSON.parse(text) as unknown;
      if (
        !isRecord(value) ||
        !isString(value.refreshToken) ||
        !(value.tenantId === null || isString(value.tenantId))
      )
        throw new Error("Invalid stored session");
      if (value.authority !== undefined && !validAuthority(value.authority))
        throw new Error("Invalid stored authority");
      return value as unknown as SavedSession;
    },
    write(value) {
      return file.write(JSON.stringify(value));
    },
    clear() {
      return file.clear();
    },
  };
}
