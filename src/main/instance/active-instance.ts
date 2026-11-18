import type { InstanceDiscovery } from "launcher/shared/core/instance-discovery.ts";
import type { InstanceProfile } from "launcher/main/instance/profile-store.ts";

/**
 * A saved instance's endpoints, from the last discovery document that passed every check.
 * Everything that talks to an instance (the account client, local server configuration, Online
 * Sharing) takes its endpoints from here and from nowhere else.
 */
export interface ActiveInstance {
  profileId: string;
  instanceId: string;
  panelOrigin: string;
  apiOrigin: string;
  /** The Online Sharing relay, `host:port`; null when the instance offers no sharing. */
  relayEndpoint: string | null;
  /** The trust root a link code must pin; null when the instance publishes none. */
  rootFingerprint: string | null;
  /** The newest verified plugin release per Minecraft version, as the instance last listed them. */
  plugin: InstanceDiscovery["plugin"];
}

export function sameInstance(
  a: Pick<ActiveInstance, "instanceId" | "apiOrigin">,
  b: Pick<ActiveInstance, "instanceId" | "apiOrigin">,
): boolean {
  return a.instanceId === b.instanceId && a.apiOrigin === b.apiOrigin;
}

export function activeInstance(profile: InstanceProfile): ActiveInstance {
  return {
    profileId: profile.id,
    instanceId: profile.instanceId,
    panelOrigin: profile.panelOrigin,
    apiOrigin: profile.apiOrigin,
    relayEndpoint:
      profile.discovery.capabilities.onlineSharing?.relayEndpoint ?? null,
    rootFingerprint: profile.discovery.trust?.rootFingerprint ?? null,
    plugin: profile.discovery.plugin,
  };
}
