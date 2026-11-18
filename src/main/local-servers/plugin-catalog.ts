import type {
  CertificationKind,
  PluginReleaseDownload,
} from "launcher/shared/core/plugin-releases.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { pluginTargetFor } from "launcher/main/instance/discover-instance.ts";
import type { DiscoveryProblem } from "launcher/main/instance/discovery-problem.ts";
import { isLoopbackHttp } from "launcher/main/instance/origins.ts";
import { isRunnableTarget } from "launcher/main/paper/artifacts.ts";

type Release = Pick<
  PluginReleaseDownload,
  "minecraftVersion" | "version" | "channel" | "requiredJavaVersion"
> & {
  /** Absent from a record an earlier launcher wrote; the instance's own listing then vouches. */
  certificationKind?: CertificationKind;
};

function isDevelopmentBuild(instance: ActiveInstance, release: Release) {
  return (
    release.certificationKind === "local-unverified" &&
    isLoopbackHttp(instance.apiOrigin)
  );
}

/**
 * The one definition of "offered": a release-channel build this launcher can run, which the
 * instance lists at exactly this plugin version, or, on a development instance at a loopback
 * HTTP address, an uncertified local build. Otherwise why not.
 */
export function releaseProblem(
  instance: ActiveInstance,
  release: Release,
): DiscoveryProblem | null {
  const { minecraftVersion } = release;
  if (release.channel !== "release" || !isRunnableTarget(release))
    return { code: "missing-plugin-target", minecraftVersion };
  if (isDevelopmentBuild(instance, release)) return null;
  const listed = pluginTargetFor(instance, minecraftVersion);
  if (!listed.ok) return listed.problem;
  const named = { minecraftVersion, pluginVersion: release.version };
  if (listed.target.pluginVersion !== release.version)
    return { code: "plugin-version-not-offered", ...named };
  return release.certificationKind === "verified" ||
    release.certificationKind === undefined
    ? null
    : { code: "unverified-plugin-release", ...named };
}

function splitVersion(version: string): { core: number[]; pre: string | null } {
  const dash = version.indexOf("-");
  return {
    core: (dash < 0 ? version : version.slice(0, dash)).split(".").map(Number),
    pre: dash < 0 ? null : version.slice(dash + 1),
  };
}

/** Negative when `a` is the lower version; prereleases sort below their release. */
function compareVersions(a: string, b: string): number {
  const left = splitVersion(a);
  const right = splitVersion(b);
  for (let i = 0; i < Math.max(left.core.length, right.core.length); i++) {
    const order = (left.core[i] ?? 0) - (right.core[i] ?? 0);
    if (order !== 0) return order;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === null) return 1;
  if (right.pre === null) return -1;
  return left.pre < right.pre ? -1 : 1;
}

/**
 * The releases a new server can be created from, one per Minecraft version: the instance's
 * verified build, else on a development instance the newest local build.
 */
export function offeredReleases(
  instance: ActiveInstance | null,
  catalog: readonly PluginReleaseDownload[],
): PluginReleaseDownload[] {
  if (!instance) return [];
  const offered = catalog.filter(
    (release) => releaseProblem(instance, release) === null,
  );
  const verified = offered.filter(
    (release) => !isDevelopmentBuild(instance, release),
  );
  const development = offered
    .filter((release) => isDevelopmentBuild(instance, release))
    .sort((a, b) => compareVersions(b.version, a.version));
  const seen = new Set<string>();
  return [...verified, ...development].filter(
    (release) =>
      !seen.has(release.minecraftVersion) &&
      !!seen.add(release.minecraftVersion),
  );
}

export type PluginNotice =
  | { kind: "update-available"; pluginVersion: string }
  | { kind: "no-longer-offered" };

/** What an installed plugin's instance now says about it; nothing while it lists that version. */
export function pluginNotice(
  instance: ActiveInstance,
  installed: Pick<
    Release,
    "minecraftVersion" | "version" | "certificationKind"
  >,
): PluginNotice | null {
  if (installed.certificationKind === "local-unverified") return null;
  const listed = pluginTargetFor(instance, installed.minecraftVersion);
  if (!listed.ok) return { kind: "no-longer-offered" };
  const order = compareVersions(listed.target.pluginVersion, installed.version);
  if (order === 0) return null;
  return order > 0
    ? { kind: "update-available", pluginVersion: listed.target.pluginVersion }
    : { kind: "no-longer-offered" };
}
