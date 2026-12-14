import { isNumber, isRecord, isString } from "launcher/shared/core/guards.ts";

export const INSTANCE_DISCOVERY_SCHEMA = "instance-discovery.v1";

/** The launcher protocol version this launcher speaks. */
export const LAUNCHER_PROTOCOL = 1;

export const INSTANCE_DISCOVERY_PATH = "/.well-known/theatron-instance";

export interface InstanceDiscoveryPluginTarget {
  minecraftVersion: string;
  pluginVersion: string;
}

/**
 * The public document an instance serves at `/.well-known/theatron-instance`: who it is, where its
 * panel and API live, which launcher protocol it accepts and which plugin releases it verified.
 */
export interface InstanceDiscovery {
  schemaVersion: typeof INSTANCE_DISCOVERY_SCHEMA;
  /** Canonical lowercase UUID. */
  instanceId: string;
  panelOrigin: string;
  apiOrigin: string;
  launcherProtocol: { current: number; minimum: number };
  plugin: { targets: InstanceDiscoveryPluginTarget[] };
  /** `null` when the instance has no trust root a plugin could pin. */
  trust: { rootFingerprint: string } | null;
  capabilities: { onlineSharing: { relayEndpoint: string } | null };
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;
const FINGERPRINT = /^[\da-f]{64}$/;

function hasExactKeys(
  value: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  const actual = Object.keys(value);
  return (
    actual.length === keys.length && keys.every((key) => actual.includes(key))
  );
}

function isCount(value: unknown): value is number {
  return isNumber(value) && Number.isInteger(value) && value >= 1;
}

function isPluginTarget(
  value: unknown,
): value is InstanceDiscoveryPluginTarget {
  return (
    isRecord(value) &&
    hasExactKeys(value, ["minecraftVersion", "pluginVersion"]) &&
    isString(value.minecraftVersion) &&
    value.minecraftVersion !== "" &&
    isString(value.pluginVersion) &&
    value.pluginVersion !== ""
  );
}

/** Strict on purpose: the instance promises exactly these fields, so an extra one is drift. */
export function isInstanceDiscovery(
  value: unknown,
): value is InstanceDiscovery {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, [
      "schemaVersion",
      "instanceId",
      "panelOrigin",
      "apiOrigin",
      "launcherProtocol",
      "plugin",
      "trust",
      "capabilities",
    ])
  )
    return false;
  const { launcherProtocol, plugin, trust, capabilities } = value;
  if (
    value.schemaVersion !== INSTANCE_DISCOVERY_SCHEMA ||
    !isString(value.instanceId) ||
    !UUID.test(value.instanceId) ||
    !isString(value.panelOrigin) ||
    !isString(value.apiOrigin)
  )
    return false;
  if (
    !isRecord(launcherProtocol) ||
    !hasExactKeys(launcherProtocol, ["current", "minimum"]) ||
    !isCount(launcherProtocol.current) ||
    !isCount(launcherProtocol.minimum) ||
    launcherProtocol.minimum > launcherProtocol.current
  )
    return false;
  if (
    !isRecord(plugin) ||
    !hasExactKeys(plugin, ["targets"]) ||
    !Array.isArray(plugin.targets) ||
    !plugin.targets.every(isPluginTarget)
  )
    return false;
  if (
    trust !== null &&
    !(
      isRecord(trust) &&
      hasExactKeys(trust, ["rootFingerprint"]) &&
      isString(trust.rootFingerprint) &&
      FINGERPRINT.test(trust.rootFingerprint)
    )
  )
    return false;
  if (!isRecord(capabilities) || !hasExactKeys(capabilities, ["onlineSharing"]))
    return false;
  const sharing = capabilities.onlineSharing;
  return (
    sharing === null ||
    (isRecord(sharing) &&
      hasExactKeys(sharing, ["relayEndpoint"]) &&
      isString(sharing.relayEndpoint))
  );
}
