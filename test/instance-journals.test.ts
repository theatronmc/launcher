import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import {
  loadJournals,
  saveJournal,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const LEGACY_API = "https://engine.theatronmc.com";

const cloudInstance: ActiveInstance = {
  profileId: "6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d",
  instanceId: "7b2c3d4e-5f6a-4b7c-9d8e-0f1a2b3c4d5e",
  panelOrigin: "https://theatronmc.com",
  apiOrigin: LEGACY_API,
  relayEndpoint: "relay.theatronmc.com:7443",
  rootFingerprint: "ab".repeat(32),
  plugin: {
    targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.3" }],
  },
};
const selfHosted: ActiveInstance = {
  profileId: "8c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f",
  instanceId: "9d4e5f6a-7b8c-4d9e-8f0a-2b3c4d5e6f7a",
  panelOrigin: "https://theatron.example.org",
  apiOrigin: "https://api.theatron.example.org",
  relayEndpoint: null,
  rootFingerprint: null,
  plugin: {
    targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.3" }],
  },
};

const listedRelease = {
  targetId: "t",
  minecraftVersion: "1.21.10",
  version: "0.4.3",
  channel: "release",
  requiredJavaVersion: 21,
  certificationKind: "verified",
} as PluginReleaseDownload;

const refuse = (): Promise<never> =>
  Promise.reject(new Error("The instance must not be contacted"));
const offline: RuntimeCloud = {
  authorize: refuse,
  admit: refuse,
  enrollment: refuse,
  extensions: refuse,
  link: refuse,
  publicAddressToken: refuse,
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "launcher-instance-journals-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function servers(
  legacyApiOrigin: string | null = LEGACY_API,
  cloud = offline,
): LocalServers {
  return new LocalServers({
    root,
    cloud,
    secret: () => {
      throw new Error("No secrets needed");
    },
    legacyApiOrigin,
    now: () => new Date("2026-11-18T10:00:00.000Z"),
  });
}

/** A server folder as an earlier launcher left it: a v1 journal, plugin config, enrollment, world. */
async function earlierServer(name = "Regno"): Promise<{
  id: string;
  tenantId: string;
  directory: string;
  journal: string;
}> {
  const id = crypto.randomUUID();
  const tenantId = crypto.randomUUID();
  const directory = join(root, id);
  const journal = JSON.stringify({
    v: 1,
    id,
    tenantId,
    serverId: crypto.randomUUID(),
    name,
    ramMb: 2048,
    target: {
      targetId: crypto.randomUUID(),
      minecraftVersion: "1.21.10",
      version: "0.4.3",
    },
    eulaAcceptedAt: "2026-10-01T09:00:00.000Z",
    phase: "ready",
    complete: true,
    minecraftPort: 25565,
  });
  await mkdir(join(directory, "plugins", "Theatron"), { recursive: true });
  await mkdir(join(directory, "world"));
  await writeFile(join(directory, "launcher.json"), journal);
  await writeFile(
    join(directory, "plugins", "Theatron", "config.yml"),
    `engine-url: "${LEGACY_API}"\n`,
  );
  await writeFile(
    join(directory, "plugins", "Theatron", "installation.json"),
    JSON.stringify({ tenantId, serverId: "kept" }),
  );
  await writeFile(join(directory, "enrollment.enc"), "sealed");
  await writeFile(join(directory, "world", "level.dat"), "world bytes");
  return { id, tenantId, directory, journal };
}

/** Every file of a server folder but its journal and the journal's backup, by content hash. */
async function folderHashes(
  directory: string,
): Promise<Record<string, string>> {
  const hashes: Record<string, string> = {};
  const walk = async (path: string) => {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (!entry.name.startsWith("launcher.json"))
        hashes[relative(directory, full)] = createHash("sha256")
          .update(await readFile(full))
          .digest("hex");
    }
  };
  await walk(directory);
  return hashes;
}

async function backups(directory: string): Promise<string[]> {
  return (await readdir(directory)).filter((name) =>
    name.startsWith("launcher.json.v1-backup-"),
  );
}

async function readJournal(
  directory: string,
): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(directory, "launcher.json"), "utf8"),
  ) as Record<string, unknown>;
}

describe("an earlier launcher's servers", () => {
  test("are bound to the saved instance at the earlier API origin, files untouched", async () => {
    const server = await earlierServer();
    const before = await folderHashes(server.directory);
    const local = servers();
    await local.initialize();
    await local.bindInstances(
      [selfHosted, cloudInstance],
      selfHosted.profileId,
    );

    expect(await readJournal(server.directory)).toMatchObject({
      v: 2,
      id: server.id,
      tenantId: server.tenantId,
      instance: {
        instanceId: cloudInstance.instanceId,
        apiOrigin: cloudInstance.apiOrigin,
        panelOrigin: cloudInstance.panelOrigin,
        rootFingerprint: cloudInstance.rootFingerprint,
      },
      bound: "migrated",
    });
    const [backup, ...more] = await backups(server.directory);
    expect(more).toEqual([]);
    expect(backup).toBe("launcher.json.v1-backup-2026-11-18T10-00-00-000Z");
    expect(await readFile(join(server.directory, backup), "utf8")).toBe(
      server.journal,
    );
    expect(await folderHashes(server.directory)).toEqual(before);
    expect(local.localNotice()).toEqual({ count: 1, host: "theatronmc.com" });
    local.dismissNotice();
    expect(local.localNotice()).toBeNull();

    // Bound to the Cloud instance, it is not listed under the active self-hosted one.
    expect(local.views(null)).toEqual([]);
    expect(local.elsewhere()).toBe(1);
    await local.bindInstances(
      [selfHosted, cloudInstance],
      cloudInstance.profileId,
    );
    expect(local.views(null).map((row) => [row.id, row.earlier])).toEqual([
      [server.id, false],
    ]);
    await local.shutdown();

    const again = servers();
    await again.initialize();
    await again.bindInstances([cloudInstance], cloudInstance.profileId);
    expect(again.localNotice()).toBeNull();
    expect(await backups(server.directory)).toEqual([backup]);
    expect(await folderHashes(server.directory)).toEqual(before);
    await again.shutdown();
  });

  test("stay in the earlier group, unchanged, while no saved instance is at that origin", async () => {
    const server = await earlierServer();
    const local = servers();
    await local.initialize();
    await local.bindInstances([selfHosted], selfHosted.profileId);

    expect(local.views(["another-tenant"])).toMatchObject([
      { id: server.id, earlier: true },
    ]);
    expect(local.bindingOf(server.id)).toBe("earlier");
    expect(local.consoleState(server.id).running).toBe(false);
    expect(() => {
      local.resume(server.id);
    }).toThrow("Add the instance it was created on");
    expect(await rejection(local.setOnlineSharing(server.id, true))).toContain(
      "Add the instance it was created on",
    );
    expect(() => {
      local.requestControl(server.id, "restart");
    }).toThrow("Add the instance it was created on");
    expect(local.localNotice()).toBeNull();
    local.requestControl(server.id, "stop");
    await local.shutdown();

    // Stopping wrote the journal again, still as version 1, with no backup.
    expect(await readJournal(server.directory)).toMatchObject({ v: 1 });
    expect((await readJournal(server.directory)).instance).toBeUndefined();
    expect(await backups(server.directory)).toEqual([]);
  });

  test("stay in the earlier group, with no profile at all", async () => {
    const server = await earlierServer();
    const local = servers();
    await local.initialize();
    await local.bindInstances([], null);
    expect(local.views(null).map((row) => row.id)).toEqual([server.id]);
    await local.shutdown();
  });

  test("are never bound when the build names no earlier API origin", async () => {
    const server = await earlierServer();
    const local = servers(null);
    await local.initialize();
    await local.bindInstances([cloudInstance], cloudInstance.profileId);
    expect(local.views(null).map((row) => row.earlier)).toEqual([true]);
    expect(
      await readFile(join(server.directory, "launcher.json"), "utf8"),
    ).toBe(server.journal);
    expect(await backups(server.directory)).toEqual([]);
    await local.shutdown();
  });
});

describe("a server created by this launcher", () => {
  test("is bound to the active instance when it is admitted", async () => {
    const local = servers();
    await local.initialize();
    await local.bindInstances(
      [selfHosted, cloudInstance],
      selfHosted.profileId,
    );
    const requestId = crypto.randomUUID();
    const tenantId = crypto.randomUUID();
    await local.create(
      tenantId,
      {
        requestId,
        name: "Nuovo",
        ramMb: 1024,
        targetId: "paper-1.21.10",
        eulaAccepted: true,
      },
      { ...listedRelease, targetId: "paper-1.21.10" },
    );
    expect(await readJournal(join(root, requestId))).toMatchObject({
      v: 2,
      tenantId,
      instance: {
        instanceId: selfHosted.instanceId,
        apiOrigin: selfHosted.apiOrigin,
        panelOrigin: selfHosted.panelOrigin,
        rootFingerprint: null,
      },
      bound: "admitted",
    });
    while (local.views(null).some((row) => row.busy)) await Bun.sleep(5);
    expect(local.views(null)[0]?.message).toBe(
      "Preparation failed. Try again.",
    );

    await local.bindInstances(
      [selfHosted, cloudInstance],
      cloudInstance.profileId,
    );
    expect(local.views(null)).toEqual([]);
    for (const attempt of [
      () => local.consoleState(requestId),
      () => {
        local.requestControl(requestId, "stop");
      },
      () => {
        local.resume(requestId);
      },
      () => local.settings(requestId),
      () => local.filesystem(requestId),
    ])
      expect(attempt).toThrow("Local server not found.");
    await local.shutdown();
  });

  test("its instance stays active while it is being prepared", async () => {
    let release!: () => void;
    const held: RuntimeCloud = {
      ...offline,
      authorize: () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    };
    const local = servers(LEGACY_API, held);
    await local.initialize();
    await local.bindInstances(
      [selfHosted, cloudInstance],
      selfHosted.profileId,
    );
    await local.create(
      crypto.randomUUID(),
      {
        requestId: crypto.randomUUID(),
        name: "Nuovo",
        ramMb: 1024,
        targetId: "t",
        eulaAccepted: true,
      },
      listedRelease,
    );
    expect(
      await rejection(
        local.bindInstances(
          [selfHosted, cloudInstance],
          cloudInstance.profileId,
        ),
      ),
    ).toBe("Stop your local servers before switching instance.");
    expect(local.views(null)).toHaveLength(1);
    release();
    await local.shutdown();
  });

  test("a server whose folder was deleted is forgotten when its instance is checked", async () => {
    const local = servers();
    await local.initialize();
    await local.bindInstances([selfHosted], selfHosted.profileId);
    const requestId = crypto.randomUUID();
    await local.create(
      crypto.randomUUID(),
      {
        requestId,
        name: "Da eliminare",
        ramMb: 1024,
        targetId: "t",
        eulaAccepted: true,
      },
      listedRelease,
    );
    while (local.views(null).some((row) => row.busy)) await Bun.sleep(5);
    expect(local.boundTo(selfHosted)).toEqual(["Da eliminare"]);
    expect(local.boundTo(cloudInstance)).toEqual([]);
    await rm(join(root, requestId), { recursive: true });
    expect(local.boundTo(selfHosted)).toEqual(["Da eliminare"]);
    await local.forgetRemovedServers();
    expect(local.boundTo(selfHosted)).toEqual([]);
    expect(local.views(null)).toEqual([]);
    await local.shutdown();
  });
});

describe("a server in use", () => {
  test("stays listed and stoppable when the account does not administer its workspace", async () => {
    let fail: (error: Error) => void = () => undefined;
    const local = servers(LEGACY_API, {
      ...offline,
      authorize: () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    });
    await local.initialize();
    await local.bindInstances([selfHosted], selfHosted.profileId);
    const requestId = crypto.randomUUID();
    await local.create(
      crypto.randomUUID(),
      {
        requestId,
        name: "In corso",
        ramMb: 1024,
        targetId: "t",
        eulaAccepted: true,
      },
      listedRelease,
    );
    expect(local.inUse(requestId)).toBe(true);
    expect(local.views(["another-tenant"]).map((row) => row.id)).toEqual([
      requestId,
    ]);

    local.requestControl(requestId, "stop");
    fail(new Error("stopped"));
    while (local.inUse(requestId)) await Bun.sleep(5);
    expect(local.views(["another-tenant"])).toEqual([]);
    expect(local.views(null).map((row) => row.id)).toEqual([requestId]);
    await local.shutdown();
  });
});

describe("Online Sharing", () => {
  async function boundServer(instance: ActiveInstance): Promise<string> {
    const id = crypto.randomUUID();
    await mkdir(join(root, id));
    await saveJournal(join(root, id), {
      v: 2,
      id,
      instance: {
        instanceId: instance.instanceId,
        apiOrigin: instance.apiOrigin,
        panelOrigin: instance.panelOrigin,
        rootFingerprint: instance.rootFingerprint,
      },
      bound: "admitted",
      tenantId: crypto.randomUUID(),
      serverId: crypto.randomUUID(),
      name: "Condiviso",
      ramMb: 2048,
      target: { targetId: "t" } as never,
      eulaAcceptedAt: "2026-11-18T10:00:00.000Z",
      phase: "stopped",
      complete: true,
    });
    return id;
  }

  test("uses the relay of the server's own instance, never another saved one", async () => {
    const onSelfHosted = await boundServer(selfHosted);
    const onCloud = await boundServer(cloudInstance);
    const local = servers();
    await local.initialize();

    await local.bindInstances(
      [selfHosted, cloudInstance],
      selfHosted.profileId,
    );
    expect(await rejection(local.setOnlineSharing(onSelfHosted, true))).toBe(
      "This instance doesn’t offer Online Sharing.",
    );

    await local.bindInstances(
      [selfHosted, cloudInstance],
      cloudInstance.profileId,
    );
    await local.setOnlineSharing(onCloud, true);
    expect(local.views(null).map((row) => [row.id, row.onlineSharing])).toEqual(
      [[onCloud, true]],
    );
    expect(await readJournal(join(root, onCloud))).toMatchObject({
      onlineSharing: true,
    });
    await local.shutdown();
  });
});

describe("the journal file", () => {
  test("a version 2 journal reads back as written", async () => {
    const id = crypto.randomUUID();
    await mkdir(join(root, id));
    const journal: Journal = {
      v: 2,
      id,
      instance: {
        instanceId: cloudInstance.instanceId,
        apiOrigin: cloudInstance.apiOrigin,
        panelOrigin: cloudInstance.panelOrigin,
        rootFingerprint: cloudInstance.rootFingerprint,
      },
      bound: "admitted",
      tenantId: crypto.randomUUID(),
      serverId: null,
      name: "Andata e ritorno",
      ramMb: 2048,
      target: { targetId: "t" } as never,
      eulaAcceptedAt: "2026-11-18T10:00:00.000Z",
      phase: "stopped",
      complete: true,
      onlineSharing: true,
    };
    await saveJournal(join(root, id), journal);
    expect(await loadJournals(root)).toEqual({
      journals: [journal],
      unreadable: false,
    });
  });

  test("a version 2 journal without a whole instance is unreadable and kept as it is", async () => {
    const id = crypto.randomUUID();
    await mkdir(join(root, id));
    const text = JSON.stringify({
      v: 2,
      id,
      instance: { instanceId: cloudInstance.instanceId, apiOrigin: LEGACY_API },
      bound: "admitted",
      tenantId: crypto.randomUUID(),
      serverId: null,
      name: "Rotto",
      ramMb: 2048,
      target: { targetId: "t" },
      eulaAcceptedAt: "2026-11-18T10:00:00.000Z",
      complete: true,
    });
    await writeFile(join(root, id, "launcher.json"), text);
    const local = servers();
    await local.initialize();
    await local.bindInstances([cloudInstance], cloudInstance.profileId);
    expect(local.views(null)).toEqual([]);
    expect(local.recoveryWarning).toBe(
      "Some local servers can’t be loaded. Their files are kept.",
    );
    expect(await readFile(join(root, id, "launcher.json"), "utf8")).toBe(text);
    expect(await backups(join(root, id))).toEqual([]);
    await local.shutdown();
  });
});
