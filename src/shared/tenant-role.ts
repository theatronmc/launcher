import type { TenantSummary } from "launcher/shared/core/auth.ts";

/** Tenant ADMIN or better: who may create, start, stop, share and configure a workspace's servers. */
export function isTenantAdmin(
  tenant: Pick<TenantSummary, "role"> | undefined,
): boolean {
  return tenant?.role === "ADMIN" || tenant?.role === "OWNER";
}
