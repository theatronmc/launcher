import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";

/** A saved instance for tests that drive local servers directly, without profiles. */
export function testInstance(
  apiOrigin: string,
  relayEndpoint: string | null = null,
  rootFingerprint: string | null = null,
  targets: ActiveInstance["plugin"]["targets"] = [
    { minecraftVersion: "1.21.10", pluginVersion: "0.4.3" },
  ],
): ActiveInstance {
  return {
    profileId: "5b0f3c1e-2d4a-4b6c-9e8f-0a1b2c3d4e5f",
    instanceId: "8c9d0e1f-2a3b-4c5d-8e6f-7a8b9c0d1e2f",
    panelOrigin: apiOrigin,
    apiOrigin,
    relayEndpoint,
    rootFingerprint,
    plugin: { targets },
  };
}

/** The fields a version 2 journal adds for a server `instance` admitted. */
export function admittedBy(instance: ActiveInstance) {
  return {
    v: 2,
    instance: {
      instanceId: instance.instanceId,
      apiOrigin: instance.apiOrigin,
      panelOrigin: instance.panelOrigin,
      rootFingerprint: instance.rootFingerprint,
    },
    bound: "admitted",
  };
}
