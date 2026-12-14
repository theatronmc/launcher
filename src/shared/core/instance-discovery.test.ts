import { describe, expect, test } from "bun:test";
import {
  isInstanceDiscovery,
  type InstanceDiscovery,
} from "launcher/shared/core/instance-discovery.ts";

const valid: InstanceDiscovery = {
  schemaVersion: "instance-discovery.v1",
  instanceId: "3f2b8c1e-7a4d-4e59-9b0a-5d6c1f8e2a47",
  panelOrigin: "https://panel.example.org",
  apiOrigin: "https://api.example.org",
  launcherProtocol: { current: 2, minimum: 1 },
  plugin: {
    targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.3" }],
  },
  trust: { rootFingerprint: "ab".repeat(32) },
  capabilities: { onlineSharing: null },
};

describe("isInstanceDiscovery", () => {
  test("accepts the document with and without optional capabilities", () => {
    expect(isInstanceDiscovery(valid)).toBe(true);
    expect(isInstanceDiscovery({ ...valid, trust: null })).toBe(true);
    expect(
      isInstanceDiscovery({
        ...valid,
        capabilities: { onlineSharing: { relayEndpoint: "relay:7443" } },
      }),
    ).toBe(true);
  });

  test.each<[string, unknown]>([
    ["an extra top-level field", { ...valid, extra: 1 }],
    ["a missing field", { ...valid, trust: undefined }],
    ["an unknown schema", { ...valid, schemaVersion: "instance-discovery.v2" }],
    [
      "an upper-case id",
      { ...valid, instanceId: valid.instanceId.toUpperCase() },
    ],
    [
      "a minimum above current",
      { ...valid, launcherProtocol: { current: 1, minimum: 2 } },
    ],
    [
      "a fractional protocol",
      { ...valid, launcherProtocol: { current: 1.5, minimum: 1 } },
    ],
    [
      "an extra protocol field",
      { ...valid, launcherProtocol: { ...valid.launcherProtocol, extra: 1 } },
    ],
    [
      "a target with an extra field",
      {
        ...valid,
        plugin: { targets: [{ ...valid.plugin.targets[0], extra: 1 }] },
      },
    ],
    [
      "an empty plugin version",
      {
        ...valid,
        plugin: { targets: [{ minecraftVersion: "1.21", pluginVersion: "" }] },
      },
    ],
    ["a short fingerprint", { ...valid, trust: { rootFingerprint: "ab" } }],
    [
      "an upper-case fingerprint",
      { ...valid, trust: { rootFingerprint: "AB".repeat(32) } },
    ],
    [
      "an extra trust field",
      { ...valid, trust: { rootFingerprint: "ab".repeat(32), extra: 1 } },
    ],
    ["a missing sharing capability", { ...valid, capabilities: {} }],
    [
      "an extra capability",
      { ...valid, capabilities: { onlineSharing: null, extra: 1 } },
    ],
    ["not an object", []],
  ])("rejects %s", (_name, value) => {
    expect(isInstanceDiscovery(value)).toBe(false);
  });
});
