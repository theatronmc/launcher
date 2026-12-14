import type { ExtensionInstallationView } from "launcher/shared/core/extensions.ts";
import type { PublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import type { ServerLinkRow } from "launcher/shared/core/server-links.ts";

/**
 * What a local server needs from the selected Theatron instance. The account domain implements it
 * with the signed-in session; local servers consume it without knowing how requests are made.
 */
export interface RuntimeCloud {
  authorize(tenantId: string, allowOffline?: boolean): Promise<void>;
  admit(
    tenantId: string,
    request: {
      name: string;
      declaredMinecraftVersion: string;
      type: "PRIVATE";
      creationRequestId: string;
    },
  ): Promise<{ id: string }>;
  enrollment(
    tenantId: string,
    serverId: string,
  ): Promise<{ token: string; expiresAt: string; linkCommand: string }>;
  link(tenantId: string, serverId: string): Promise<ServerLinkRow | null>;
  extensions(
    tenantId: string,
    serverId: string,
  ): Promise<ExtensionInstallationView>;
  /** Rejects with `SharingRefused` when the engine refuses rather than being unreachable. */
  publicAddressToken(
    tenantId: string,
    serverId: string,
  ): Promise<PublicAddressTokenResponse>;
}
