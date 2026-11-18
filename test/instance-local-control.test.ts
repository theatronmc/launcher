import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LauncherResult } from "launcher/shared/ipc.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import { NativeOAuth } from "launcher/main/account/native-oauth.ts";
import { sessionStore } from "launcher/main/account/session-store.ts";
import { LauncherHost } from "launcher/main/app/launcher-host.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import {
  fakeInstance,
  plainSecret,
  type FakeInstance,
} from "launcher-test/fixtures/fake-instance.ts";

const ID_A = "3d9c4e85-6f7a-4b8c-9d0e-3f4a5b6c7d8e";
const ID_B = "4e0d5f96-7a8b-4c9d-8e1f-4a5b6c7d8e9f";
const ID_C = "5f1e6a07-8b9c-4d0e-9f2a-5b6c7d8e9f0a";

let directory: string;
let a: FakeInstance;
let b: FakeInstance;
let local: LocalServers;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-local-control-"));
  a = fakeInstance({ tag: "a", instanceId: ID_A });
  b = fakeInstance({ tag: "b", instanceId: ID_B, relayEndpoint: null });
});
afterEach(async () => {
  await local.shutdown();
  a.stop();
  b.stop();
  await rm(directory, { recursive: true, force: true });
});

/** Saved profiles for `instances`, the first one active; `signedIn` ones hold a session. */
async function seed(
  instances: FakeInstance[],
  signedIn: FakeInstance[] = instances,
): Promise<string[]> {
  const profiles = new InstanceProfiles({ directory });
  await profiles.load();
  const ids: string[] = [];
  for (const instance of instances) {
    const found = await profiles.discover(instance.origin);
    if (!found.ok) throw new Error(found.problem.code);
    const profile = await profiles.save(found.instance);
    if (signedIn.includes(instance))
      await sessionStore(profiles.directoryOf(profile.id), plainSecret).write({
        apiOrigin: instance.origin,
        refreshToken: `refresh-${instance.tag}`,
        tenantId: null,
        locale: "en",
        authority: {
          user: {
            id: `user-${instance.tag}`,
            email: `${instance.tag}@example.org`,
            role: "MEMBER",
          },
          tenants: [],
        },
      });
    ids.push(profile.id);
  }
  await profiles.select(ids[0] ?? null);
  return ids;
}

/** A stopped server folder: bound to `instance` when given, else an earlier launcher's. */
async function server(name: string, instance?: FakeInstance): Promise<string> {
  const id = crypto.randomUUID();
  const folder = join(directory, "local-servers", id);
  await mkdir(join(folder, "world"), { recursive: true });
  await writeFile(join(folder, "world", "level.dat"), "world");
  await writeFile(
    join(folder, "server.properties"),
    "online-mode=true\nmotd=A Minecraft Server\n",
  );
  await writeFile(
    join(folder, "launcher.json"),
    JSON.stringify({
      ...(instance
        ? {
            v: 2,
            instance: {
              instanceId: instance === a ? ID_A : ID_B,
              apiOrigin: instance.origin,
              panelOrigin: instance.origin,
              rootFingerprint: null,
            },
            bound: "admitted",
          }
        : { v: 1 }),
      id,
      tenantId: crypto.randomUUID(),
      serverId: crypto.randomUUID(),
      name,
      ramMb: 2048,
      target: { targetId: "t", minecraftVersion: "1.21.10", version: "0.4.3" },
      eulaAcceptedAt: "2026-10-01T09:00:00.000Z",
      phase: "stopped",
      complete: true,
    }),
  );
  return id;
}

async function host(
  wrap: (cloud: RuntimeCloud) => RuntimeCloud = (cloud) => cloud,
) {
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
    cloud: wrap(launcher.runtimeCloud()),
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

function failure(result: LauncherResult): string {
  if (result.ok) throw new Error("Expected the command to fail");
  return result.message;
}

/** Stop, console, files and settings all answer for `runtimeId`. */
async function controlsLocally(launcher: LauncherHost, runtimeId: string) {
  const console = expectOk(
    await launcher.invoke({ kind: "consoleState", runtimeId }),
  );
  expect(console.state.localConsole?.runtimeId).toBe(runtimeId);
  const listed = expectOk(
    await launcher.invoke({ kind: "listLocalDirectory", runtimeId, path: "" }),
  );
  expect(listed.directory?.entries.map((row) => row.name)).toContain("world");
  const settings = expectOk(
    await launcher.invoke({ kind: "localSettings", runtimeId }),
  );
  expect(settings.settings?.motd).toBe("A Minecraft Server");
  expectOk(await launcher.invoke({ kind: "stopLocal", runtimeId }));
}

describe("local control does not depend on the account", () => {
  test("a blocked instance's servers stay listed and locally controllable", async () => {
    await seed([a]);
    const bound = await server("Regno", a);
    const earlier = await server("Vecchio");
    a.becomes(ID_C);
    const launcher = await host();
    const seen = a.credentials().length;

    const state = expectOk(await launcher.invoke({ kind: "localState" })).state;
    expect(state.profiles[0]?.status).toBe("blocked");
    expect(state.user).toBeNull();
    expect(
      state.localServers.map((row) => [row.name, row.earlier]).sort(),
    ).toEqual([
      ["Regno", false],
      ["Vecchio", true],
    ]);
    await controlsLocally(launcher, bound);
    await controlsLocally(launcher, earlier);

    expect(
      failure(await launcher.invoke({ kind: "resumeLocal", runtimeId: bound })),
    ).toContain("different Theatron instance");
    expect(
      failure(
        await launcher.invoke({
          kind: "setOnlineSharing",
          runtimeId: bound,
          enabled: true,
        }),
      ),
    ).toContain("different Theatron instance");
    expect(a.credentials().length).toBe(seen);
  });

  test("signed out, every server of the instance is listed for local control only", async () => {
    await seed([a], []);
    const bound = await server("Regno", a);
    const launcher = await host();

    const state = expectOk(await launcher.invoke({ kind: "localState" })).state;
    expect(state.user).toBeNull();
    expect(state.localServers.map((row) => row.id)).toEqual([bound]);
    await controlsLocally(launcher, bound);
    expect(
      failure(await launcher.invoke({ kind: "resumeLocal", runtimeId: bound })),
    ).toContain("Sign in again");

    const signIn = launcher.invoke({ kind: "loginBrowser" });
    await Bun.sleep(20);
    await controlsLocally(launcher, bound);
    await launcher.invoke({ kind: "cancelOAuth" });
    expect((await signIn).ok).toBe(false);
    expect(a.credentials()).toEqual([]);
  });

  test("signed in, a server is controlled only through a workspace the account administers", async () => {
    await seed([a]);
    const bound = await server("Regno", a);
    const earlier = await server("Vecchio");
    const launcher = await host();

    const state = expectOk(await launcher.invoke({ kind: "state" })).state;
    expect(state.user?.id).toBe("user-a");
    expect(state.localServers.map((row) => row.id)).toEqual([earlier]);
    expect(
      (await launcher.invoke({ kind: "consoleState", runtimeId: bound })).ok,
    ).toBe(false);
    await controlsLocally(launcher, earlier);
    expect(
      failure(
        await launcher.invoke({ kind: "resumeLocal", runtimeId: earlier }),
      ),
    ).toContain("Add the instance it was created on");
  });
});

describe("servers stay with the instance that admitted them", () => {
  test("switching lists another instance's servers only under it", async () => {
    const [profileA, profileB] = await seed([a, b], []);
    const bound = await server("Regno", a);
    const earlier = await server("Vecchio");
    const launcher = await host();

    const onB = expectOk(
      await launcher.invoke({ kind: "selectProfile", profileId: profileB }),
    ).state;
    expect(onB.localServers.map((row) => row.id)).toEqual([earlier]);
    expect(onB.localElsewhere).toBe(1);
    expect(
      failure(await launcher.invoke({ kind: "stopLocal", runtimeId: bound })),
    ).toBe("Local server not found.");

    const onA = expectOk(
      await launcher.invoke({ kind: "selectProfile", profileId: profileA }),
    ).state;
    expect(onA.localServers.map((row) => row.id).sort()).toEqual(
      [bound, earlier].sort(),
    );
    expect(onA.localElsewhere).toBe(0);
    expect(b.credentials()).toEqual([]);
  });

  test("an instance with servers on it is not removed; its servers stay on disk", async () => {
    const [profileA, profileB] = await seed([a, b]);
    const bound = await server("Regno", a);
    await server("Vecchio");
    const launcher = await host();

    expectOk(
      await launcher.invoke({ kind: "removeProfile", profileId: profileB }),
    );
    const refused = await launcher.invoke({
      kind: "removeProfile",
      profileId: profileA,
    });
    expect(failure(refused)).toBe(
      "These local servers belong to this instance: Regno. To remove it, delete their folders first; otherwise keep it.",
    );
    expect(refused.state.activeProfileId).toBe(profileA);
    const folder = join(directory, "local-servers", bound);
    expect(existsSync(join(folder, "launcher.json"))).toBe(true);

    await rm(folder, { recursive: true });
    const removed = expectOk(
      await launcher.invoke({ kind: "removeProfile", profileId: profileA }),
    ).state;
    expect(removed.profiles).toEqual([]);
    expect(removed.localServers.map((row) => row.name)).toEqual(["Vecchio"]);
  });
});

describe("Stop always works", () => {
  test("for a running server, through a pending sign-in and without administering its workspace", async () => {
    await seed([a]);
    const bound = await server("Regno", a);
    let fail: (error: Error) => void = () => undefined;
    const launcher = await host((cloud) => ({
      ...cloud,
      authorize: () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    }));
    expect(
      expectOk(await launcher.invoke({ kind: "state" })).state.localServers,
    ).toEqual([]);

    local.resume(bound);
    const running = expectOk(
      await launcher.invoke({ kind: "localState" }),
    ).state;
    expect(running.localServers.map((row) => row.id)).toEqual([bound]);

    const tenants = a.requests.filter(
      (request) => request.path === "/api/tenants",
    ).length;
    const release = a.hold("/api/tenants");
    const refreshing = launcher.invoke({ kind: "state" });
    while (
      a.requests.filter((request) => request.path === "/api/tenants").length ===
      tenants
    )
      await Bun.sleep(5);
    const signIn = launcher.invoke({ kind: "loginBrowser" });
    await Bun.sleep(20);

    expectOk(await launcher.invoke({ kind: "consoleState", runtimeId: bound }));
    const stopping = expectOk(
      await launcher.invoke({ kind: "stopLocal", runtimeId: bound }),
    ).state;
    expect(stopping.localServers.map((row) => row.phase)).toEqual(["stopping"]);

    release();
    await refreshing;
    await Bun.sleep(20);
    await launcher.invoke({ kind: "cancelOAuth" });
    expect((await signIn).ok).toBe(false);
    fail(new Error("stopped"));
  });

  test("for a server of the earlier launcher, while a switch is in progress", async () => {
    const [, profileB] = await seed([a, b], []);
    const earlier = await server("Vecchio");
    const launcher = await host();
    const release = b.hold("/.well-known/theatron-instance");
    const discoveries = () =>
      b.requests.filter(
        (request) => request.path === "/.well-known/theatron-instance",
      ).length;
    const before = discoveries();
    const switching = launcher.invoke({
      kind: "selectProfile",
      profileId: profileB,
    });
    while (discoveries() === before) await Bun.sleep(5);

    expectOk(
      await launcher.invoke({ kind: "consoleState", runtimeId: earlier }),
    );
    expectOk(await launcher.invoke({ kind: "stopLocal", runtimeId: earlier }));
    release();
    expectOk(await switching);
  });
});

describe("switching holds server starts", () => {
  test("no server starts while starts are held, so none can turn busy mid-switch", async () => {
    await seed([a]);
    const bound = await server("Regno", a);
    await host();
    local.holdStarts(true);
    expect(() => {
      local.resume(bound);
    }).toThrow();
    expect(local.inUse(bound)).toBe(false);
    local.holdStarts(false);
    local.resume(bound);
    expect(local.inUse(bound)).toBe(true);
  });
});

describe("servers from an earlier launcher", () => {
  test("are not restarted: the refusal comes before anything stops", async () => {
    await seed([a], []);
    const earlier = await server("Vecchio");
    const launcher = await host();
    expect(
      failure(
        await launcher.invoke({ kind: "restartLocal", runtimeId: earlier }),
      ),
    ).toContain("Add the instance it was created on");
  });
});
