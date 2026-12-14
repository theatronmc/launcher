import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LauncherResult } from "launcher/shared/ipc.ts";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import { NativeOAuth } from "launcher/main/account/native-oauth.ts";
import { sessionStore } from "launcher/main/account/session-store.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import { LauncherHost } from "launcher/main/app/launcher-host.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import {
  fakeInstance,
  plainSecret,
  type FakeInstance,
} from "launcher-test/fixtures/fake-instance.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const ID_A = "3d9c4e85-6f7a-4b8c-9d0e-3f4a5b6c7d8e";
const ID_B = "4e0d5f96-7a8b-4c9d-8e1f-4a5b6c7d8e9f";
const TENANT = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const spare = {
  id: crypto.randomUUID(),
  name: "Nuovo",
  active: true,
  minecraftVersion: null,
  bedrockSupport: false,
  updatedAt: "2026-10-01T09:00:00.000Z",
};
const used = { ...spare, id: crypto.randomUUID(), minecraftVersion: "1.21.10" };
let directory: string;
let a: FakeInstance;
let b: FakeInstance;
let mirror: ReturnType<typeof Bun.serve>;
let mirrorHits: string[];
let local: LocalServers;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-plugin-catalog-"));
  mirrorHits = [];
  mirror = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      mirrorHits.push(new URL(request.url).pathname);
      return new Response("jar");
    },
  });
  a = fakeInstance({
    tag: "a",
    servers: [spare, used],
    instanceId: ID_A,
    pluginTargets: [
      { minecraftVersion: "1.21.10", pluginVersion: "0.4.3" },
      { minecraftVersion: "1.21.4", pluginVersion: "0.4.3" },
    ],
    tenants: [
      {
        id: TENANT,
        name: "Workspace",
        slug: "workspace",
        role: "OWNER",
        active: true,
        createdAt: "2026-10-01T09:00:00.000Z",
      },
    ],
  });
  b = fakeInstance({ tag: "b", instanceId: ID_B });
});
afterEach(async () => {
  await local.shutdown();
  void mirror.stop(true);
  a.stop();
  b.stop();
  await rm(directory, { recursive: true, force: true });
});

function build(
  minecraftVersion: string,
  version: string,
  overrides: Partial<PluginReleaseDownload> = {},
): PluginReleaseDownload {
  return {
    targetId: crypto.randomUUID(),
    target: `paper-${minecraftVersion}`,
    version,
    channel: "release",
    featured: false,
    minecraftVersion,
    requiredJavaVersion: 21,
    paperBuild: 1,
    paperServerSha256: "0".repeat(64),
    jarUrl: `http://127.0.0.1:${String(mirror.port)}/${minecraftVersion}.jar`,
    jarSha256: "1".repeat(64),
    jarSize: 3,
    certificationKind: "verified",
    ...overrides,
  };
}

async function seed(): Promise<void> {
  const profiles = new InstanceProfiles({ directory });
  await profiles.load();
  let first: string | null = null;
  for (const instance of [a, b]) {
    const found = await profiles.discover(instance.origin);
    if (!found.ok) throw new Error(found.problem.code);
    const profile = await profiles.save(found.instance);
    first ??= profile.id;
    if (instance === a)
      await sessionStore(profiles.directoryOf(profile.id), plainSecret).write({
        apiOrigin: instance.origin,
        refreshToken: "refresh-a",
        tenantId: TENANT,
        locale: "en",
        authority: {
          user: { id: "user-a", email: "a@example.org", role: "MEMBER" },
          tenants: [
            {
              id: TENANT,
              name: "Workspace",
              slug: "workspace",
              role: "OWNER",
              active: true,
              createdAt: "2026-10-01T09:00:00.000Z",
            },
          ],
        },
      });
  }
  await profiles.select(first);
}

async function host(): Promise<LauncherHost> {
  const profiles = new InstanceProfiles({ directory });
  const launcher = new LauncherHost({
    profiles,
    parseCommand,
    defaultInstance: null,
    endSession: () => Promise.resolve(),
    createClient: (profile) =>
      new LauncherClient({
        config: {
          apiOrigin: profile.apiOrigin,
          panelOrigin: profile.panelOrigin,
        },
        store: sessionStore(profiles.directoryOf(profile.id), plainSecret),
        parseCommand,
        openExternal: () => Promise.resolve(),
        oauth: new NativeOAuth(profile.apiOrigin, () => Promise.resolve()),
      }),
  });
  await launcher.initialize();
  local = new LocalServers({
    root: join(directory, "local-servers"),
    cloud: launcher.runtimeCloud(),
    secret: plainSecret,
  });
  await local.initialize();
  await launcher.attachLocalServers(local);
  return launcher;
}

function expectOk(
  result: LauncherResult,
): Extract<LauncherResult, { ok: true }> {
  if (!result.ok) throw new Error(result.message);
  return result;
}

function create(release: PluginReleaseDownload) {
  return {
    kind: "createLocal" as const,
    input: {
      requestId: crypto.randomUUID(),
      name: "Nuovo",
      ramMb: 1024,
      targetId: release.targetId,
      eulaAccepted: true as const,
    },
  };
}

const serverFolders = async () =>
  existsSync(join(directory, "local-servers"))
    ? readdir(join(directory, "local-servers"))
    : [];

describe("creating a server from the instance's verified releases", () => {
  test("offers the listed verified release of each Minecraft version, and a development build on loopback", async () => {
    const releases = [
      build("1.21.10", "0.4.4"),
      build("1.21.10", "0.4.3"),
      build("1.21.4", "0.4.3"),
      build("1.21.3", "0.4.1", { certificationKind: "local-unverified" }),
      build("1.21.3", "0.4.2", { certificationKind: "local-unverified" }),
      build("1.20.6", "0.4.1", { certificationKind: "legacy-declared" }),
      build("1.19.4", "0.4.3"),
    ];
    a.serves(releases);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));

    const { state } = expectOk(await launcher.invoke({ kind: "localOptions" }));
    expect(
      state.localOptions?.targets.map(
        ({ minecraftVersion, pluginVersion }) =>
          `${minecraftVersion}@${pluginVersion}`,
      ),
    ).toEqual(["1.21.10@0.4.3", "1.21.4@0.4.3", "1.21.3@0.4.2"]);
  });

  test("offers a development build when the instance lists no verified plugin at all", async () => {
    a.lists([]);
    a.serves([
      build("1.21.3", "0.4.2", { certificationKind: "local-unverified" }),
    ]);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));

    const { state } = expectOk(await launcher.invoke({ kind: "localOptions" }));
    expect(
      state.localOptions?.targets.map((row) => row.minecraftVersion),
    ).toEqual(["1.21.3"]);
  });

  test("refuses a version the instance does not list before any download or admission", async () => {
    const unlisted = build("1.19.4", "0.4.3");
    a.serves([build("1.21.10", "0.4.3"), unlisted]);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));

    const refused = await launcher.invoke(create(unlisted));
    expect(refused.ok).toBe(false);
    expect(refused.ok ? "" : refused.message).toBe(
      "This instance has no verified plugin for Minecraft 1.19.4. Pick another version.",
    );
    expect(mirrorHits).toEqual([]);
    expect(
      a.requests.filter(
        (request) =>
          request.method === "POST" && request.path === "/api/tenants/servers",
      ),
    ).toEqual([]);
    expect(await serverFolders()).toEqual([]);
  });

  test("refuses an unverified build the instance no longer vouches for", async () => {
    const unverified = build("1.21.4", "0.4.3", {
      certificationKind: "legacy-declared",
    });
    a.serves([unverified]);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));

    const refused = await launcher.invoke(create(unverified));
    expect(refused.ok ? "" : refused.message).toContain(
      "is not a verified release",
    );
    expect(mirrorHits).toEqual([]);
    expect(await serverFolders()).toEqual([]);
  });

  test("reuses a server only in the active workspace, including on request replay", async () => {
    const release = build("1.21.10", "0.4.3");
    a.serves([release]);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));
    const command = create(release);
    const reuse = (serverId: string) => ({
      ...command,
      input: { ...command.input, serverId },
    });
    expect(() => parseCommand(reuse("invalid"))).toThrow();
    expect((await launcher.invoke(reuse(used.id))).ok).toBe(false);
    expect((await launcher.invoke(reuse(crypto.randomUUID()))).ok).toBe(false);
    expect(await serverFolders()).toHaveLength(0);
    expectOk(await launcher.invoke(reuse(spare.id)));
    while (local.views(null).some((row) => row.busy)) await Bun.sleep(5);
    expect(local.views(null)[0].serverId).toBe(spare.id);
    expect((await launcher.invoke(command)).ok).toBe(false);
    const second = create(release);
    expect(
      (
        await launcher.invoke({
          ...second,
          input: { ...second.input, serverId: spare.id },
        })
      ).ok,
    ).toBe(false);
    expect(await serverFolders()).toHaveLength(1);
    expect(
      a.requests.filter(
        (row) => row.method === "POST" && row.path === "/api/tenants/servers",
      ),
    ).toEqual([]);
    expect(b.credentials()).toEqual([]);
  });

  test("accepts a development build on a loopback instance and asks only that instance", async () => {
    const development = build("1.21.3", "0.4.2", {
      certificationKind: "local-unverified",
    });
    a.serves([development]);
    await seed();
    const launcher = await host();
    expectOk(await launcher.invoke({ kind: "state" }));

    expectOk(await launcher.invoke(create(development)));
    while (local.views(null).some((row) => row.busy)) await Bun.sleep(5);

    expect(await serverFolders()).toHaveLength(1);
    expect(
      a.requests.some(
        (request) => request.path === "/api/tenants/plugin-releases",
      ),
    ).toBe(true);
    expect(b.requests.map((request) => request.path)).toEqual([
      "/.well-known/theatron-instance",
    ]);
    expect(b.credentials()).toEqual([]);
  });
});

describe("a server that already runs", () => {
  async function installed(minecraftVersion: string, version: string) {
    const id = crypto.randomUUID();
    const folder = join(directory, "local-servers", id);
    await mkdir(folder, { recursive: true });
    await writeFile(
      join(folder, "launcher.json"),
      JSON.stringify({
        v: 2,
        instance: {
          instanceId: ID_A,
          apiOrigin: a.origin,
          panelOrigin: a.origin,
          rootFingerprint: null,
        },
        bound: "admitted",
        id,
        tenantId: TENANT,
        serverId: crypto.randomUUID(),
        name: `Server ${minecraftVersion}`,
        ramMb: 2048,
        target: build(minecraftVersion, version),
        eulaAcceptedAt: "2026-10-01T09:00:00.000Z",
        phase: "stopped",
        complete: true,
        runtimeInstalled: true,
      }),
    );
    return id;
  }

  test("keeps its plugin and only notes what the instance now says about it", async () => {
    await seed();
    const current = await installed("1.21.10", "0.4.3");
    const older = await installed("1.21.4", "0.4.2");
    const gone = await installed("1.19.4", "0.4.0");
    const launcher = await host();

    const { state } = expectOk(await launcher.invoke({ kind: "localState" }));
    const notice = (id: string) =>
      state.localServers.find((row) => row.id === id)?.pluginNotice;
    expect(notice(current)).toBeNull();
    expect(notice(older)).toBe(
      "A newer verified plugin (0.4.3) is available for this server. It keeps running on its current version until you update it.",
    );
    expect(notice(gone)).toBe(
      "This plugin version is no longer offered by the instance. The server keeps running on it.",
    );
  });
});

describe("a server's plugin and the instance's release list, without a session", () => {
  const unreachable = (): Promise<never> =>
    Promise.reject(new Error("The instance must not be contacted"));
  const offline: RuntimeCloud = {
    authorize: unreachable,
    admit: unreachable,
    enrollment: unreachable,
    extensions: unreachable,
    link: unreachable,
    publicAddressToken: unreachable,
  };
  const request = () => ({
    requestId: crypto.randomUUID(),
    name: "Nuovo",
    ramMb: 1024,
    targetId: "t",
    eulaAccepted: true as const,
  });
  function instanceAt(apiOrigin: string): ActiveInstance {
    return {
      profileId: "5b0f3c1e-2d4a-4b6c-9e8f-0a1b2c3d4e5f",
      instanceId: ID_A,
      panelOrigin: apiOrigin,
      apiOrigin,
      relayEndpoint: null,
      rootFingerprint: null,
      plugin: {
        targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.3" }],
      },
    };
  }
  async function servers(instance: ActiveInstance) {
    local = new LocalServers({
      root: join(directory, "local-servers"),
      cloud: offline,
      secret: plainSecret,
    });
    await local.initialize();
    await local.bindInstances([instance], instance.profileId);
    return local;
  }

  test("an unverified build is refused on an instance that is not a local development one", async () => {
    const manager = await servers(instanceAt("https://theatron.example.org"));
    const message = await rejection(
      manager.create(
        TENANT,
        request(),
        build("1.21.10", "0.4.3", { certificationKind: "local-unverified" }),
      ),
    );
    expect(message).toContain("is not a verified release");
    expect(await serverFolders()).toEqual([]);
  });

  test("a server that has not installed its plugin is refused once the instance stops listing it", async () => {
    const manager = await servers(instanceAt("https://theatron.example.org"));
    const release = build("1.21.10", "0.4.3");
    const input = request();
    await manager.create(TENANT, input, release);
    while (manager.views(null).some((row) => row.busy)) await Bun.sleep(5);
    expect(manager.views(null)[0].phase).toBe("failed");

    await manager.shutdown();
    const later = await servers({
      ...instanceAt("https://theatron.example.org"),
      plugin: {
        targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.4" }],
      },
    });
    later.resume(input.requestId);
    while (later.views(null).some((view) => view.busy)) await Bun.sleep(5);
    expect(later.views(null)[0].message).toBe(
      "This instance no longer offers plugin 0.4.3 for Minecraft 1.21.10. Pick another version.",
    );
    expect(mirrorHits).toEqual([]);
  });
});
