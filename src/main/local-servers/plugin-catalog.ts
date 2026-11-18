import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { pluginTargetFor } from "launcher/main/instance/discover-instance.ts";
import type { DiscoveryProblem } from "launcher/main/instance/discovery-problem.ts";
import { isLoopbackHttp } from "launcher/main/instance/origins.ts";
import { isRunnableTarget } from "launcher/main/paper/artifacts.ts";

/**
 * Why `release` may not be installed for `instance`: the instance must list this exact plugin
 * version for its Minecraft version, and vouch for it. Only a development instance on this
 * computer may offer a build that is not certified.
 */
export function releaseProblem(
  instance: ActiveInstance,
  release: Pick<
    PluginReleaseDownload,
    "minecraftVersion" | "version" | "certificationKind"
  >,
): DiscoveryProblem | null {
  const { minecraftVersion } = release;
  const listed = pluginTargetFor(instance, minecraftVersion);
  if (!listed.ok) return listed.problem;
  const named = { minecraftVersion, pluginVersion: release.version };
  if (listed.target.pluginVersion !== release.version)
    return { code: "plugin-version-not-offered", ...named };
  const certified = release.certificationKind === "verified";
  const developmentBuild =
    release.certificationKind === "local-unverified" &&
    isLoopbackHttp(instance.apiOrigin);
  return certified || developmentBuild
    ? null
    : { code: "unverified-plugin-release", ...named };
}

/** The releases a new server can be created from: one per Minecraft version the instance lists. */
export function offeredReleases(
  instance: ActiveInstance | null,
  catalog: readonly PluginReleaseDownload[],
): PluginReleaseDownload[] {
  if (!instance) return [];
  return catalog.filter(
    (release) =>
      release.channel === "release" &&
      isRunnableTarget(release) &&
      releaseProblem(instance, release) === null,
  );
}

export type PluginNotice =
  | { kind: "update-available"; pluginVersion: string }
  | { kind: "no-longer-offered" };

/** What an installed plugin's instance now says about it; nothing while it still lists it. */
export function pluginNotice(
  instance: ActiveInstance,
  installed: Pick<PluginReleaseDownload, "minecraftVersion" | "version">,
): PluginNotice | null {
  const listed = pluginTargetFor(instance, installed.minecraftVersion);
  if (!listed.ok) return { kind: "no-longer-offered" };
  return listed.target.pluginVersion === installed.version
    ? null
    : { kind: "update-available", pluginVersion: listed.target.pluginVersion };
}
