import { describe, expect, test } from "bun:test";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import {
  offeredReleases,
  pluginNotice,
  releaseProblem,
} from "launcher/main/local-servers/plugin-catalog.ts";

function instance(
  apiOrigin: string,
  targets: [string, string][],
): ActiveInstance {
  return {
    profileId: "5b0f3c1e-2d4a-4b6c-9e8f-0a1b2c3d4e5f",
    instanceId: "8c9d0e1f-2a3b-4c5d-8e6f-7a8b9c0d1e2f",
    panelOrigin: apiOrigin,
    apiOrigin,
    relayEndpoint: null,
    rootFingerprint: null,
    plugin: {
      targets: targets.map(([minecraftVersion, pluginVersion]) => ({
        minecraftVersion,
        pluginVersion,
      })),
    },
  };
}

function release(
  minecraftVersion: string,
  version: string,
  overrides: Partial<PluginReleaseDownload> = {},
): PluginReleaseDownload {
  return {
    targetId: `${minecraftVersion}-${version}`,
    target: `paper-${minecraftVersion}`,
    version,
    channel: "release",
    featured: false,
    minecraftVersion,
    requiredJavaVersion: 21,
    paperBuild: 1,
    paperServerSha256: null,
    jarUrl: "https://downloads.example.org/plugin.jar",
    jarSha256: "0".repeat(64),
    jarSize: 1,
    certificationKind: "verified",
    ...overrides,
  };
}

const production = instance("https://theatron.example.org", [
  ["1.21.10", "0.4.3"],
  ["1.21.4", "0.4.3"],
]);
const development = instance("http://localhost:3000", [["1.21.10", "0.4.3"]]);

describe("offeredReleases", () => {
  test("offers the listed verified release of each Minecraft version and nothing else", () => {
    const catalog = [
      release("1.21.10", "0.4.4"),
      release("1.21.10", "0.4.3"),
      release("1.21.4", "0.4.3"),
      release("1.20.6", "0.4.3"),
      release("1.21.4", "0.4.3", { channel: "beta", targetId: "beta" }),
    ];
    expect(
      offeredReleases(production, catalog).map(
        ({ minecraftVersion, version }) => `${minecraftVersion}@${version}`,
      ),
    ).toEqual(["1.21.10@0.4.3", "1.21.4@0.4.3"]);
  });

  test("leaves out a release this launcher cannot run", () => {
    expect(
      offeredReleases(production, [
        release("1.21.10", "0.4.3", { requiredJavaVersion: 17 }),
        release("1.21.4", "0.4.3"),
      ]).map((offered) => offered.minecraftVersion),
    ).toEqual(["1.21.4"]);
  });

  test("offers nothing without an instance", () => {
    expect(offeredReleases(null, [release("1.21.10", "0.4.3")])).toEqual([]);
  });

  test("offers a development build only on a loopback instance", () => {
    const build = release("1.21.10", "0.4.3", {
      certificationKind: "local-unverified",
    });
    expect(offeredReleases(production, [build])).toEqual([]);
    expect(
      offeredReleases(
        instance("https://localhost:3000", [["1.21.10", "0.4.3"]]),
        [build],
      ),
    ).toEqual([]);
    expect(offeredReleases(development, [build])).toEqual([build]);
  });

  test("never offers a build whose certification predates the instance's checks", () => {
    const build = release("1.21.10", "0.4.3", {
      certificationKind: "legacy-declared",
    });
    expect(offeredReleases(development, [build])).toEqual([]);
  });
});

describe("releaseProblem", () => {
  test("names a Minecraft version the instance does not list", () => {
    expect(releaseProblem(production, release("1.20.6", "0.4.3"))).toEqual({
      code: "missing-plugin-target",
      minecraftVersion: "1.20.6",
    });
  });

  test("names a plugin version the instance no longer lists", () => {
    expect(releaseProblem(production, release("1.21.10", "0.4.2"))).toEqual({
      code: "plugin-version-not-offered",
      minecraftVersion: "1.21.10",
      pluginVersion: "0.4.2",
    });
  });

  test("refuses an unverified build on a production instance", () => {
    expect(
      releaseProblem(
        production,
        release("1.21.10", "0.4.3", { certificationKind: "local-unverified" }),
      ),
    ).toEqual({
      code: "unverified-plugin-release",
      minecraftVersion: "1.21.10",
      pluginVersion: "0.4.3",
    });
  });

  test("accepts a verified build", () => {
    expect(releaseProblem(production, release("1.21.10", "0.4.3"))).toBeNull();
  });
});

describe("pluginNotice", () => {
  test("says nothing while the instance still lists the installed version", () => {
    expect(pluginNotice(production, release("1.21.10", "0.4.3"))).toBeNull();
  });

  test("points at the newer verified version", () => {
    expect(pluginNotice(production, release("1.21.10", "0.4.2"))).toEqual({
      kind: "update-available",
      pluginVersion: "0.4.3",
    });
  });

  test("says the version is no longer offered when its Minecraft version is gone", () => {
    expect(pluginNotice(production, release("1.20.6", "0.4.3"))).toEqual({
      kind: "no-longer-offered",
    });
  });
});
