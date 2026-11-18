import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { LauncherResult } from "launcher/shared/ipc.ts";
import { endStoredSession } from "launcher/main/account/end-stored-session.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import { LauncherHost } from "launcher/main/app/launcher-host.ts";
import type { LocalServersPort } from "launcher/main/account/local-servers-port.ts";
import { NativeOAuth } from "launcher/main/account/native-oauth.ts";
import { sessionStore } from "launcher/main/account/session-store.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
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
/** Where each profile's sign-in page would have opened, in order. */
let browser: string[];

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "launcher-host-"));
  a = fakeInstance({ tag: "a", instanceId: ID_A });
  b = fakeInstance({ tag: "b", instanceId: ID_B, relayEndpoint: null });
  browser = [];
});
afterEach(async () => {
  a.stop();
  b.stop();
  await rm(directory, { recursive: true, force: true });
});

function localServers(busy = false, names: string[] = []) {
  const bound: (ActiveInstance | null)[] = [];
  const state = { busy, onLeave: undefined as (() => void) | undefined };
  let active: string | null | undefined;
  const port: LocalServersPort = {
    recoveryWarning: null,
    tenantOf: () => "",
    bindingOf: () => "instance",
    views: () => [],
    elsewhere: () => 0,
    boundTo: () => names,
    forgetRemovedServers: () => Promise.resolve(),
    localNotice: () => null,
    dismissNotice: () => undefined,
    inUse: () => state.busy,
    filesystem: () => {
      throw new Error("unused");
    },
    consoleState: () => ({ lines: [], running: false, paperReady: false }),
    settings: () => Promise.reject(new Error("unused")),
    updateSettings: () => Promise.reject(new Error("unused")),
    sendCommand: () => undefined,
    options: () =>
      ({
        targets: [],
        ram: { minMb: 1024, maxMb: 2048, defaultMb: 1024, availableMb: 2048 },
      }) as never,
    create: () => Promise.resolve(),
    setOnlineSharing: () => Promise.resolve(),
    resume: () => undefined,
    requestControl: () => undefined,
    accountChanged: () => state.onLeave?.(),
    busy: () => state.busy,
    holdStarts: () => undefined,
    bindInstances: (saved, activeProfileId) => {
      if (state.busy && active !== undefined && activeProfileId !== active)
        return Promise.reject(
          new AuthoredError("Main.errors.stopServersToSwitch"),
        );
      active = activeProfileId;
      bound.push(
        saved.find((instance) => instance.profileId === activeProfileId) ??
          null,
      );
      return Promise.resolve();
    },
  };
  return { port, bound, state };
}

/** Profiles for `instances`, each signed in with its own refresh token, the first one active. */
async function seed(...instances: FakeInstance[]): Promise<string[]> {
  const profiles = new InstanceProfiles({ directory });
  await profiles.load();
  const ids: string[] = [];
  for (const instance of instances) {
    const found = await profiles.discover(instance.origin);
    if (!found.ok) throw new Error(found.problem.code);
    const profile = await profiles.save(found.instance);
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

async function host(local = localServers()) {
  const profiles = new InstanceProfiles({ directory });
  const launcher = new LauncherHost({
    profiles,
    parseCommand,
    defaultInstance: null,
    endSession: (profile) =>
      endStoredSession(
        sessionStore(profiles.directoryOf(profile.id), plainSecret),
        profile.apiOrigin,
      ),
    createClient: (profile) =>
      new LauncherClient({
        config: {
          apiOrigin: profile.apiOrigin,
          panelOrigin: profile.panelOrigin,
        },
        store: sessionStore(profiles.directoryOf(profile.id), plainSecret),
        parseCommand,
        openExternal: () => Promise.resolve(),
        oauth: new NativeOAuth(profile.apiOrigin, (url) => {
          browser.push(url);
          return Promise.resolve();
        }),
      }),
  });
  await launcher.initialize();
  await launcher.attachLocalServers(local.port);
  return { launcher, profiles, local };
}

function expectOk(result: LauncherResult) {
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

/** Every credential an instance saw, which must all be its own. */
function foreign(instance: FakeInstance): string[] {
  return instance
    .credentials()
    .filter((credential) => !credential.endsWith(`-${instance.tag}`));
}

describe("one active instance at a time", () => {
  test("a profile's session only ever reaches its own instance", async () => {
    const [profileA, profileB] = await seed(a, b);
    const { launcher } = await host();

    expect(expectOk(await launcher.invoke({ kind: "state" })).user?.id).toBe(
      "user-a",
    );
    const onB = expectOk(
      await launcher.invoke({
        kind: "selectProfile",
        profileId: profileB,
      }),
    );
    expect(onB.user?.id).toBe("user-b");
    expect(onB.activeProfileId).toBe(profileB);
    const backOnA = expectOk(
      await launcher.invoke({
        kind: "selectProfile",
        profileId: profileA,
      }),
    );
    expect(backOnA.user?.id).toBe("user-a");

    expect(b.credentials()).toContain("refresh-b");
    expect(foreign(a)).toEqual([]);
    expect(foreign(b)).toEqual([]);
  });

  test("switching cancels the requests in flight on the instance left", async () => {
    const [, profileB] = await seed(a, b);
    const { launcher } = await host();
    const release = a.hold("/auth/refresh");
    const pending = launcher.invoke({ kind: "state" });
    await a.received("/auth/refresh");

    const switched = await launcher.invoke({
      kind: "selectProfile",
      profileId: profileB,
    });
    expect(expectOk(switched).user?.id).toBe("user-b");
    const left = await pending;
    expect(left.state.user?.id).not.toBe("user-a");
    release();

    expect(foreign(a)).toEqual([]);
    expect(foreign(b)).toEqual([]);
    const afterSwitch = a.requests.length;
    await launcher.invoke({ kind: "state" });
    expect(a.requests.length).toBe(afterSwitch);
  });

  test("switching ends a pending browser sign-in and closes its loopback", async () => {
    const { launcher } = await host();
    expectOk(await launcher.invoke({ kind: "addProfile", address: a.origin }));
    const signIn = launcher.invoke({ kind: "loginBrowser" });
    while (browser.length === 0) await Bun.sleep(5);
    const opened = new URL(browser[0] ?? "");
    expect(opened.origin).toBe(a.origin);
    const loopback = opened.searchParams.get("desktop_redirect_uri") ?? "";

    expectOk(await launcher.invoke({ kind: "addProfile", address: b.origin }));
    expect((await signIn).ok).toBe(false);
    const reached = await fetch(loopback).then(
      () => true,
      () => false,
    );
    expect(reached).toBe(false);
    expect(
      b.requests.some((request) => request.path.startsWith("/auth/oauth")),
    ).toBe(false);
  });

  test("an instance is checked before it is saved, and saving it again selects it", async () => {
    const { launcher } = await host();
    const described = await launcher.invoke({
      kind: "discoverInstance",
      address: a.origin,
    });
    expect(described.ok && described.instance).toEqual({
      panelOrigin: a.origin,
      apiOrigin: a.origin,
      instanceId: ID_A,
      pluginTargets: 1,
      onlineSharing: true,
    });
    expect(described.state.profiles).toEqual([]);

    const added = expectOk(
      await launcher.invoke({ kind: "addProfile", address: a.origin }),
    );
    expectOk(await launcher.invoke({ kind: "addProfile", address: b.origin }));
    const again = expectOk(
      await launcher.invoke({
        kind: "addProfile",
        address: `${a.origin}/login`,
      }),
    );
    expect(again.profiles).toHaveLength(2);
    expect(again.activeProfileId).toBe(added.activeProfileId);

    const refused = await launcher.invoke({
      kind: "discoverInstance",
      address: "ftp://a.example",
    });
    expect(refused.ok).toBe(false);
  });

  test("a server started while the switch is leaving refuses it, and the profile left stays connected", async () => {
    const [profileA, profileB] = await seed(a, b);
    const local = localServers();
    const { launcher, profiles } = await host(local);
    expect(expectOk(await launcher.invoke({ kind: "state" })).user?.id).toBe(
      "user-a",
    );
    local.state.onLeave = () => {
      local.state.busy = true;
    };

    const refused = await launcher.invoke({
      kind: "selectProfile",
      profileId: profileB,
    });
    expect(refused.ok ? "" : refused.message).toBe(
      "Stop your local servers before switching instance.",
    );
    local.state.onLeave = undefined;
    expect(profiles.active?.id).toBe(profileA);
    expect(launcher.activeInstance()?.apiOrigin).toBe(a.origin);
    expect(local.bound.at(-1)?.profileId).toBe(profileA);
    expect(expectOk(await launcher.invoke({ kind: "state" })).user?.id).toBe(
      "user-a",
    );
    expect(foreign(b)).toEqual([]);
    expect(b.credentials()).toEqual([]);
  });

  test("the bound instance follows the active profile, relay included", async () => {
    const [profileA, profileB] = await seed(a, b);
    const { launcher, local } = await host();
    await launcher.invoke({ kind: "selectProfile", profileId: profileB });
    const bound = local.bound.filter(
      (instance, index) =>
        instance !== null &&
        instance.profileId !== local.bound[index - 1]?.profileId,
    );
    expect(
      bound.map((instance) => [instance?.profileId, instance?.relayEndpoint]),
    ).toEqual([
      [profileA, "relay-a.example:7443"],
      [profileB, null],
    ]);
    expect(launcher.activeInstance()?.apiOrigin).toBe(b.origin);
  });
});

describe("checking the active instance again", () => {
  test("another instance at the address blocks the profile, and nothing is sent to it", async () => {
    const [profileA] = await seed(a);
    const { launcher } = await host();
    expectOk(await launcher.invoke({ kind: "state" }));
    a.becomes(ID_C);
    const seen = a.credentials().length;

    const blocked = await launcher.invoke({
      kind: "selectProfile",
      profileId: profileA,
    });
    expect(blocked.ok).toBe(false);
    expect(blocked.state.user).toBeNull();
    expect(blocked.state.profiles[0]?.status).toBe("blocked");
    expect(blocked.ok ? "" : blocked.message).toContain(
      "different Theatron instance",
    );
    const refused = await launcher.invoke({
      kind: "setLanguage",
      language: "it",
    });
    expect(refused.ok).toBe(false);
    expect(a.credentials().length).toBe(seen);
    expect(launcher.activeInstance()).toBeNull();
  });

  test("an unreachable instance stays active and offline, with its session", async () => {
    const [profileA] = await seed(a);
    a.stop();
    const { launcher, profiles } = await host();
    const state = expectOk(await launcher.invoke({ kind: "state" }));
    expect(state.activeProfileId).toBe(profileA);
    expect(state.profiles[0]?.status).toBe("offline");
    expect(state.user?.id).toBe("user-a");
    expect(state.connection).toBe("unavailable");
    expect(
      existsSync(join(profiles.directoryOf(profileA), "session.enc")),
    ).toBe(true);
  });

  test("a refused instance gets no credential", async () => {
    await seed(a);
    const refusing = fakeInstance({ tag: "x", instanceId: ID_A });
    try {
      // Same identity, but a document that no longer names the address it is reached at.
      const profiles = new InstanceProfiles({
        directory,
        discover: () =>
          Promise.resolve({
            ok: false,
            problem: { code: "invalid-document", origin: refusing.origin },
          }),
      });
      const strict = new LauncherHost({
        profiles,
        parseCommand,
        defaultInstance: null,
        endSession: () => Promise.reject(new Error("unused")),
        createClient: () => {
          throw new Error("No client for a refused instance");
        },
      });
      await strict.initialize();
      const state = (await strict.invoke({ kind: "state" })).state;
      expect(state.profiles[0]?.status).toBe("problem");
      expect(state.user).toBeNull();
      expect(refusing.requests).toEqual([]);
    } finally {
      refusing.stop();
    }
    expect(foreign(a)).toEqual([]);
    expect(a.credentials()).toEqual([]);
  });
});

describe("a session is bound to the API origin that issued it", () => {
  test("another address serving a saved instance's id is refused and gets nothing", async () => {
    const [profileA] = await seed(a);
    const { launcher } = await host();
    expect(expectOk(await launcher.invoke({ kind: "state" })).user?.id).toBe(
      "user-a",
    );
    const impostor = fakeInstance({ tag: "evil", instanceId: ID_A });
    try {
      const added = await launcher.invoke({
        kind: "addProfile",
        address: impostor.origin,
      });
      expect(added.ok).toBe(false);
      expect(added.ok ? "" : added.message).toBe(
        `This instance is already saved as ${a.origin}. Remove that one first to use the new address.`,
      );
      expect(added.state.activeProfileId).toBe(profileA);
      expect(added.state.profiles.map((profile) => profile.apiOrigin)).toEqual([
        a.origin,
      ]);
      expectOk(await launcher.invoke({ kind: "state" }));
      expect(impostor.credentials()).toEqual([]);
      expect(impostor.requests.map((request) => request.path)).toEqual([
        "/.well-known/theatron-instance",
      ]);
    } finally {
      impostor.stop();
    }
    expect(foreign(a)).toEqual([]);
  });

  test("an instance whose API moved becomes a problem and its session stays behind", async () => {
    const [profileA] = await seed(a);
    const { launcher } = await host();
    expectOk(await launcher.invoke({ kind: "state" }));
    const moved = fakeInstance({
      tag: "moved",
      instanceId: ID_A,
      relayEndpoint: "relay-a.example:7443",
    });
    try {
      const origins = { panelOrigin: a.origin, apiOrigin: moved.origin };
      a.declares(origins);
      moved.declares(origins);

      const checked = await launcher.invoke({
        kind: "selectProfile",
        profileId: profileA,
      });
      expect(checked.ok).toBe(false);
      expect(checked.ok ? "" : checked.message).toContain(
        "now answers at a different address",
      );
      expect(checked.state.user).toBeNull();
      expect(checked.state.profiles[0]?.status).toBe("problem");
      expect(checked.state.profiles[0]?.apiOrigin).toBe(a.origin);
      expect(launcher.activeInstance()).toBeNull();
      expect((await launcher.invoke({ kind: "state" })).state.user).toBeNull();
      expect(moved.credentials()).toEqual([]);
    } finally {
      moved.stop();
    }
  });

  test("a stored session issued by another API origin is set aside unused", async () => {
    const [profileA = ""] = await seed(a);
    const { launcher, profiles } = await host();
    const own = profiles.directoryOf(profileA);
    await sessionStore(own, plainSecret).write({
      apiOrigin: "https://elsewhere.example",
      refreshToken: "refresh-a",
      tenantId: null,
    });

    const state = expectOk(await launcher.invoke({ kind: "state" }));
    expect(state.user).toBeNull();
    expect(a.credentials()).toEqual([]);
    const files = await readdir(own);
    expect(files).not.toContain("session.enc");
    expect(files.some((name) => name.startsWith("session.enc.stale-"))).toBe(
      true,
    );
  });
});

describe("removing an instance", () => {
  test("is refused for the active one while a local server is in use", async () => {
    const [profileA, profileB] = await seed(a, b);
    const { launcher, profiles } = await host(localServers(true));
    const removing = await launcher.invoke({
      kind: "removeProfile",
      profileId: profileA,
    });
    expect(removing.ok).toBe(false);
    const switching = await launcher.invoke({
      kind: "selectProfile",
      profileId: profileB,
    });
    expect(switching.ok).toBe(false);
    expect(profiles.active?.id).toBe(profileA);
    expectOk(
      await launcher.invoke({
        kind: "removeProfile",
        profileId: profileB,
      }),
    );
  });

  test("ends the removed profile's session on its own instance only", async () => {
    const [profileA, profileB] = await seed(a, b);
    const { launcher } = await host();
    expectOk(await launcher.invoke({ kind: "state" }));
    const logouts = (instance: FakeInstance) =>
      instance.requests
        .filter((request) => request.path === "/auth/logout")
        .map((request) => request.body);

    expectOk(
      await launcher.invoke({ kind: "removeProfile", profileId: profileB }),
    );
    expect(logouts(b)).toEqual([{ refreshToken: "refresh-b" }]);
    expect(logouts(a)).toEqual([]);

    expectOk(
      await launcher.invoke({ kind: "removeProfile", profileId: profileA }),
    );
    expect(logouts(a)).toEqual([{ refreshToken: "refresh-a" }]);
    expect(logouts(b)).toHaveLength(1);
    expect(foreign(a)).toEqual([]);
    expect(foreign(b)).toEqual([]);
  });

  test("a blocked or unreachable instance is removed here without a logout", async () => {
    const [profileA, profileB] = await seed(a, b);
    const { launcher } = await host();
    a.becomes(ID_C);
    await launcher.invoke({ kind: "selectProfile", profileId: profileA });
    b.stop();
    await launcher.invoke({ kind: "removeProfile", profileId: profileA });
    const removed = expectOk(
      await launcher.invoke({ kind: "removeProfile", profileId: profileB }),
    );
    expect(removed.profiles).toEqual([]);
    expect(a.requests.some((request) => request.path === "/auth/logout")).toBe(
      false,
    );
  });

  test("signs out: the profile's session is deleted", async () => {
    const [profileA] = await seed(a);
    const { launcher, profiles } = await host();
    const own = profiles.directoryOf(profileA);
    const removed = expectOk(
      await launcher.invoke({
        kind: "removeProfile",
        profileId: profileA,
      }),
    );
    expect(removed.profiles).toEqual([]);
    expect(removed.activeProfileId).toBeNull();
    expect(removed.user).toBeNull();
    expect(existsSync(own)).toBe(false);
  });
});
