import type { InstanceProfile } from "launcher/main/instance/profile-store.ts";

/**
 * The instance the launcher works with right now. Everything that talks to an instance (the
 * account client, local server configuration, Online Sharing) takes its endpoints from here and
 * from nowhere else.
 */
export interface ActiveInstance {
  profileId: string;
  instanceId: string;
  panelOrigin: string;
  apiOrigin: string;
  /** The Online Sharing relay, `host:port`; null when the instance offers no sharing. */
  relayEndpoint: string | null;
}

export function activeInstance(profile: InstanceProfile): ActiveInstance {
  return {
    profileId: profile.id,
    instanceId: profile.instanceId,
    panelOrigin: profile.panelOrigin,
    apiOrigin: profile.apiOrigin,
    relayEndpoint:
      profile.discovery.capabilities.onlineSharing?.relayEndpoint ?? null,
  };
}
