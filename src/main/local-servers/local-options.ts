import { totalmem } from "node:os";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { LocalOptions } from "launcher/shared/local-servers.ts";

const MIB = 1024 * 1024;

/** What a new server can be: the RAM left to promise and one release target per Minecraft version. */
export function localOptions(
  targets: PluginReleaseDownload[],
  allocatedRamMb: number,
): LocalOptions {
  const totalRamMb = Math.floor(totalmem() / MIB);
  const maxRamMb = Math.max(
    0,
    Math.floor((totalRamMb - 2048 - allocatedRamMb) / 256) * 256,
  );
  const versions = new Set<string>();
  const available = targets.filter(
    (target) =>
      target.channel === "release" &&
      !versions.has(target.minecraftVersion) &&
      !!versions.add(target.minecraftVersion),
  );
  const recommended =
    available.find((target) => target.featured) ?? available[0];
  return {
    maxRamMb,
    allocatedRamMb,
    recommendedRamMb: Math.min(2048, maxRamMb),
    targets: available.map((target) => ({
      id: target.targetId,
      minecraftVersion: target.minecraftVersion,
      pluginVersion: target.version,
      javaVersion: target.requiredJavaVersion,
      recommended: target === recommended,
    })),
  };
}
