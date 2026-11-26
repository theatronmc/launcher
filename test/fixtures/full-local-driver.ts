/**
 * The launcher half of the clean-runtime rehearsal: creates a local server against a running
 * engine, signs in through the browser flow, drives the console, switches accounts, restarts and
 * checks the world and installation identity survive. `argv[2]` is the fixture folder.
 */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { ServerLinkRow } from "launcher/shared/core/server-links.ts";
import type { LauncherCommand } from "launcher/shared/ipc.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import type { SavedSession } from "launcher/main/account/session-store.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { webSignIn } from "launcher-test/fixtures/web-sign-in.ts";
import { testInstance } from "launcher-test/fixtures/active-instance.ts";
import { childWorkerHost } from "launcher-test/fixtures/child-worker-host.ts";

/** What the engine harness leaves in `fixture.json`. */
interface Fixture {
  engine: string;
  tenantId: string;
  email: string;
  otherAdminEmail: string;
  password: string;
  cookie: string;
  target: string;
}

interface Identity {
  tenantId: string;
  serverId: string;
  installationId: string;
}

interface ExtensionState {
  desired: unknown;
  runtime?: { state?: string };
}

const root = process.argv[2];
if (!root) throw new Error("Usage: full-local-driver.ts <fixture folder>");
const fixture = JSON.parse(
  await readFile(join(root, "fixture.json"), "utf8"),
) as Fixture;

async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${fixture.engine}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      Cookie: fixture.cookie,
      "X-Tenant-Id": fixture.tenantId,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok)
    throw new Error(`Fixture API ${path}: ${String(response.status)}`);
  return (await response.json()) as T;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

async function worldIdentityBytes(directory: string): Promise<Buffer> {
  if (fixture.target === "paper-26.2") {
    // Paper 26 stores the persistent world UUID in dimension metadata instead of uid.dat.
    return gunzipSync(
      await readFile(
        join(
          directory,
          "world/dimensions/minecraft/overworld/data/paper/metadata.dat",
        ),
      ),
    );
  }
  return readFile(join(directory, "world/uid.dat"));
}

const vault = new Map<string, string>();
const recovery = { enrollmentReplyLost: false, admissionId: null as string | null };
const cloud: RuntimeCloud = {
  async authorize() {
    await api("/api/tenants/servers");
  },
  admit: (_tenant, body) => api("/api/tenants/servers", body),
  async enrollment(_tenant, server) {
    const reply = await api<{
      token: string;
      expiresAt: string;
      linkCommand: string;
    }>(`/api/tenants/servers/${server}/installation-enrollment-token`, {});
    if (
      process.env.LAUNCHER_FIXTURE_LOST_ENROLLMENT_REPLY === "true" &&
      !recovery.enrollmentReplyLost
    ) {
      recovery.enrollmentReplyLost = true;
      throw new Error("Fixture dropped successful enrollment token response");
    }
    return reply;
  },
  async link(_tenant, server) {
    const rows = await api<{ data: ServerLinkRow[] }>(
      "/api/tenants/server-links",
    );
    return rows.data.find((row) => row.serverId === server) ?? null;
  },
  extensions: (_tenant, server) =>
    api(`/api/tenants/servers/${server}/extensions/installation`),
  publicAddressToken: (_tenant, server) =>
    api(`/api/tenants/servers/${server}/public-address-token`, {}),
};
const discovery = (await (
  await fetch(`${fixture.engine}/.well-known/theatron-instance`)
).json()) as {
  trust: { rootFingerprint: string } | null;
  plugin: ActiveInstance["plugin"];
};
const instance = testInstance(
  fixture.engine,
  null,
  discovery.trust?.rootFingerprint ?? null,
  discovery.plugin.targets,
);
const manager = new LocalServers({
  root: join(root, "servers"),
  cloud,
  secret: (path) => ({
    read: () => Promise.resolve(vault.get(path) ?? null),
    write: (value) => {
      vault.set(path, value);
      return Promise.resolve();
    },
    clear: () => {
      vault.delete(path);
      return Promise.resolve();
    },
  }),
  worker: childWorkerHost(
    process.env.LAUNCHER_FIXTURE_WORKER ??
      fileURLToPath(
        new URL("../../src/main/paper/paper-worker.ts", import.meta.url),
      ),
  ),
});
const view = () => manager.views([fixture.tenantId]).at(0);
const requestId = randomUUID();
let passed = false;
try {
  await manager.initialize();
  await manager.bindInstances([instance], instance.profileId);
  const targets = await api<PluginReleaseDownload[]>(
    "/api/tenants/plugin-releases",
  );
  const target = targets.find((row) => row.target === fixture.target);
  if (!target) throw new Error(`No ${fixture.target} release`);
  await manager.create(
    fixture.tenantId,
    {
      requestId,
      name: "Normal clean launcher",
      ramMb: 1536,
      targetId: target.targetId,
      eulaAccepted: true,
    },
    target,
  );
  const deadline = Date.now() + 15 * 60_000;
  while (view()?.busy) {
    await writeFile(join(root, "progress.json"), JSON.stringify(view()));
    if (Date.now() > deadline)
      throw new Error("Full clean setup deadline exceeded");
    await sleep(1000);
  }
  if (recovery.enrollmentReplyLost) {
    const interrupted = view();
    assert.ok(interrupted);
    assert.equal(interrupted.complete, false);
    assert.equal(interrupted.phase, "failed");
    recovery.admissionId = interrupted.serverId;
    manager.resume(requestId);
    while (view()?.busy) {
      if (Date.now() > deadline)
        throw new Error("Enrollment recovery deadline exceeded");
      await sleep(1000);
    }
    assert.equal(view()?.serverId, recovery.admissionId);
    const servers = await api<{ data: unknown[] }>("/api/tenants/servers");
    assert.equal(
      servers.data.length,
      1,
      "Retry must not consume another server slot",
    );
  }
  const complete = view();
  assert.ok(complete);
  await writeFile(join(root, "progress.json"), JSON.stringify(complete));
  assert.equal(complete.complete, true, complete.message ?? "Setup incomplete");
  assert.equal(complete.linked, true);
  assert.equal(complete.paperReady, true);
  const dir = join(root, "servers", requestId);
  const identity = await readJson<Identity>(
    join(dir, "plugins/Theatron/installation.json"),
  );
  assert.equal(identity.serverId, complete.serverId);
  assert.equal(identity.tenantId, fixture.tenantId);
  const config = await readFile(
    join(dir, "plugins/Theatron/config.yml"),
    "utf8",
  );
  assert.ok(!/^local-development:\s*true/m.test(config));
  let saved: SavedSession | null = null;
  // Sign-in goes through the browser; its half is played over HTTP.
  const browser = webSignIn(fixture.engine);
  const signIn = (email: string) => {
    browser.as(email, fixture.password);
    return client.invoke({ kind: "loginBrowser" });
  };
  const invoke = (command: LauncherCommand) => client.invoke(command);
  const client = new LauncherClient({
    config: {
      apiOrigin: fixture.engine,
      panelOrigin: "https://theatron.example",
    },
    store: {
      read: () => Promise.resolve(saved),
      write: (value) => {
        saved = value;
        return Promise.resolve();
      },
      clear: () => {
        saved = null;
        return Promise.resolve();
      },
      setAside: () => {
        saved = null;
        return Promise.resolve();
      },
    },
    parseCommand,
    openExternal: () => Promise.resolve(),
    oauth: browser.oauth,
  });
  client.attachLocalServers(manager);
  assert.equal((await signIn(fixture.email)).ok, true);
  const ownerBefore = await readJson<unknown>(join(dir, "paper-owner.json"));
  assert.equal(
    (
      await invoke({
        kind: "sendCommand",
        runtimeId: requestId,
        input: "say launcher-console-149",
      })
    ).ok,
    true,
  );
  const loggedOut = await invoke({ kind: "logout" });
  assert.equal(loggedOut.state.user, null);
  assert.equal(loggedOut.state.localConsole, null);
  assert.equal(
    manager.consoleState(requestId).running,
    true,
    "Logout leaves owned Paper running",
  );
  const signedOut = await invoke({
    kind: "consoleState",
    runtimeId: requestId,
  });
  assert.equal(signedOut.ok, true, "Signed out, the console stays local");
  assert.equal(signedOut.state.localConsole?.running, true);
  assert.equal((await signIn(fixture.otherAdminEmail)).ok, true);
  const nextAdmin = await invoke({
    kind: "consoleState",
    runtimeId: requestId,
  });
  assert.equal(nextAdmin.ok, true);
  assert.equal(nextAdmin.state.localConsole?.running, true);
  assert.deepEqual(
    await readJson<unknown>(join(dir, "paper-owner.json")),
    ownerBefore,
    "Same-workspace account switch retains the same Java owner",
  );
  while (
    !manager
      .consoleState(requestId)
      .lines.some((line) => line.includes("launcher-console-149"))
  ) {
    if (Date.now() > deadline)
      throw new Error("Console command did not reach Paper");
    await sleep(100);
  }
  assert.equal(
    (
      await invoke({
        kind: "sendCommand",
        runtimeId: requestId,
        input: "/minecraft:stop",
      })
    ).ok,
    true,
  );
  assert.equal(view()?.phase, "stopping");
  while (view()?.busy) {
    if (Date.now() > deadline)
      throw new Error("Console stop deadline exceeded");
    await sleep(100);
  }
  assert.equal(manager.consoleState(requestId).running, false);
  assert.ok((await readFile(join(dir, "world/level.dat"))).length > 0);
  const worldIdentity = await worldIdentityBytes(dir);
  manager.resume(requestId);
  while (view()?.busy) {
    if (Date.now() > deadline) throw new Error("Restart deadline exceeded");
    await sleep(1000);
  }
  for (;;) {
    const rows = await api<{ data: ServerLinkRow[] }>(
      "/api/tenants/server-links",
    );
    const link = rows.data.find((row) => row.serverId === complete.serverId);
    if (link?.status === "online") break;
    if (Date.now() > deadline) throw new Error("Restart did not reconnect");
    await sleep(1000);
  }
  let extensionState: ExtensionState;
  for (;;) {
    extensionState = await api<ExtensionState>(
      `/api/tenants/servers/${String(complete.serverId)}/extensions/installation`,
    );
    if (extensionState.runtime?.state === "ready") break;
    if (Date.now() > deadline)
      throw new Error("Restart extension did not become ready");
    await sleep(1000);
  }
  await writeFile(
    join(root, "extension-evidence.json"),
    JSON.stringify(extensionState, null, 2),
  );
  assert.ok(
    extensionState.desired,
    "Real first-party release must produce desired installation",
  );
  const restoredIdentity = await readJson<Identity>(
    join(dir, "plugins/Theatron/installation.json"),
  );
  assert.equal(restoredIdentity.installationId, identity.installationId);
  assert.deepEqual(await worldIdentityBytes(dir), worldIdentity);
  passed = true;
} finally {
  await manager.shutdown();
  await writeFile(
    join(root, "driver-result.json"),
    JSON.stringify(
      {
        passed,
        enrollmentReplyLost: recovery.enrollmentReplyLost,
        recoveredAdmissionId: recovery.admissionId,
        views: manager.views([fixture.tenantId]),
        credentialVaultCleared: vault.size === 0,
      },
      null,
      2,
    ),
  );
}
