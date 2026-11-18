import type { TenantSummary } from "launcher/shared/core/auth.ts";
import type { PagedResult } from "launcher/shared/core/pagination.ts";
import type { ServerLinkRow } from "launcher/shared/core/server-links.ts";
import type { ServerSummary } from "launcher/shared/core/servers.ts";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { ApiRequest } from "launcher/main/account/api-transport.ts";

/** The workspaces the account belongs to; a customer launcher leaves out staff-only memberships. */
export async function fetchTenants(
  request: ApiRequest,
  pageSize: number,
): Promise<TenantSummary[]> {
  const tenants: TenantSummary[] = [];
  for (let offset = 0; ;) {
    const page = await request<{ items: TenantSummary[]; total: number }>(
      `/api/tenants?limit=${String(pageSize)}&offset=${String(offset)}`,
    );
    tenants.push(...page.items);
    offset += page.items.length;
    if (offset >= page.total) break;
    if (!page.items.length) throw new Error("Incomplete workspace page");
  }
  return tenants.filter((tenant) => tenant.active && tenant.role !== null);
}

/** Every server of a workspace, each with its link state. */
export async function fetchFleet(
  request: ApiRequest,
  tenantId: string,
  pageSize: number,
): Promise<{ servers: LauncherServer[]; total: number }> {
  const servers: ServerSummary[] = [];
  let total = 0;
  for (let offset = 0; ;) {
    const page = await request<PagedResult<ServerSummary>>(
      `/api/tenants/servers?limit=${String(pageSize)}&offset=${String(offset)}`,
      undefined,
      tenantId,
    );
    total = page.total;
    servers.push(...page.data);
    offset += page.data.length;
    if (offset >= total) break;
    if (!page.data.length) throw new Error("Incomplete fleet page");
  }
  const links = await request<{ data: ServerLinkRow[] }>(
    "/api/tenants/server-links",
    undefined,
    tenantId,
  );
  return {
    total,
    servers: servers.map(
      ({ id, name, active, minecraftVersion, bedrockSupport, updatedAt }) => {
        const link = links.data.find((row) => row.serverId === id);
        return {
          id,
          name,
          active,
          minecraftVersion,
          bedrockSupport,
          updatedAt,
          link: link
            ? {
                status: link.status,
                onlinePlayers: link.onlinePlayers,
                pluginVersion: link.pluginVersion,
                minecraftVersion: link.minecraftVersion,
                tps: link.tps,
                lastSeenAt: link.lastSeenAt,
                bedrock: link.bedrock,
                bedrockRuntime: link.moduleHealth?.bedrock ?? null,
              }
            : null,
        };
      },
    ),
  };
}
