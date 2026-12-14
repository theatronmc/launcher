import { expect, test } from "bun:test";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import {
  FileLog,
  closeServerLog,
  setServerLogOpener,
} from "launcher/main/platform/logger.ts";
import {
  admittedBy,
  testInstance,
} from "launcher-test/fixtures/active-instance.ts";

const never = (): Promise<never> =>
  Promise.reject(new Error("Initialization must not contact the cloud"));
const cloud: RuntimeCloud = {
  authorize: never,
  admit: never,
  enrollment: never,
  extensions: never,
  link: never,
  publicAddressToken: never,
};

test("damaged journals remain untouched while healthy servers can be listed and controlled", async () => {
  const root = await mkdtemp(join(tmpdir(), "launcher-journal-"));
  const tenantId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const journal = {
    v: 1,
    id,
    tenantId,
    serverId: crypto.randomUUID(),
    name: "Healthy",
    ramMb: 2048,
    target: { targetId: crypto.randomUUID() },
    eulaAcceptedAt: new Date().toISOString(),
    complete: true,
  };
  const records = [
    JSON.stringify(journal),
    '{"v":1,',
    "null",
    JSON.stringify({ ...journal, id: crypto.randomUUID(), ramMb: -1 }),
  ];
  const paths: string[] = [];
  try {
    for (const [index, record] of records.entries()) {
      const directory = join(root, index === 0 ? id : crypto.randomUUID());
      await mkdir(directory);
      const path = join(directory, "launcher.json");
      paths.push(path);
      await writeFile(path, record);
      await writeFile(join(directory, "world.dat"), "world must survive");
    }
    // A damaged journal may belong to a server running any runtime: keep them all.
    await mkdir(join(root, "java", "21-orphan"), { recursive: true });
    const local = new LocalServers({
      root,
      cloud,
      secret: () => {
        throw new Error("No secrets needed");
      },
    });
    await local.initialize();
    expect(await readdir(join(root, "java"))).toEqual(["21-orphan"]);
    expect(local.views([tenantId]).map((server) => server.id)).toEqual([id]);
    expect(local.recoveryWarning).toBe(
      "Some local servers can’t be loaded. Their files are kept.",
    );
    expect(local.consoleState(id).running).toBe(false);
    await local.shutdown();
    for (const [index, path] of paths.entries()) {
      if (index > 0) expect(await readFile(path, "utf8")).toBe(records[index]);
      expect(await readFile(join(path, "..", "world.dat"), "utf8")).toBe(
        "world must survive",
      );
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("shared Java runtimes no healthy journal references are collected at startup", async () => {
  const root = await mkdtemp(join(tmpdir(), "launcher-journal-"));
  const id = crypto.randomUUID();
  const java = {
    url: "https://example.com/jdk.tar.gz",
    sha256: "a".repeat(64),
    size: 1,
    major: 21,
    platform: "darwin",
    architecture: "arm64",
    archive: "tar.gz",
  };
  try {
    await mkdir(join(root, id));
    await writeFile(
      join(root, id, "launcher.json"),
      JSON.stringify({
        v: 1,
        id,
        tenantId: crypto.randomUUID(),
        serverId: crypto.randomUUID(),
        name: "Healthy",
        ramMb: 2048,
        target: { targetId: crypto.randomUUID() },
        eulaAcceptedAt: new Date().toISOString(),
        complete: true,
        artifacts: { java, paper: {}, plugin: {} },
      }),
    );
    const used = `21-${"a".repeat(16)}`;
    for (const name of [used, `${used}.tar.gz`, `21-${"b".repeat(16)}`])
      await mkdir(join(root, "java", name), { recursive: true });
    await writeFile(join(root, "java", "21-stale.tar.gz.1234.part"), "");
    const local = new LocalServers({
      root,
      cloud,
      secret: () => {
        throw new Error("No secrets needed");
      },
    });
    await local.initialize();
    expect((await readdir(join(root, "java"))).sort()).toEqual([
      used,
      `${used}.tar.gz`,
    ]);
    await local.shutdown();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("each server's preparation lands in its own log; an older console capture moves beside it", async () => {
  const root = await mkdtemp(join(tmpdir(), "launcher-journal-"));
  const tenantId = crypto.randomUUID();
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const instance = testInstance("http://localhost:3000");
  setServerLogOpener((folder) => FileLog.open(folder));
  try {
    for (const [index, id] of ids.entries()) {
      await mkdir(join(root, id));
      await writeFile(
        join(root, id, "launcher.json"),
        JSON.stringify({
          ...admittedBy(instance),
          id,
          tenantId,
          serverId: crypto.randomUUID(),
          name: `Server ${String(index)}`,
          ramMb: 2048,
          target: { targetId: crypto.randomUUID() },
          eulaAcceptedAt: new Date().toISOString(),
          complete: true,
        }),
      );
    }
    const [first, second] = ids as [string, string];
    await writeFile(join(root, first, "launcher-console.log"), "old output\n");
    await writeFile(join(root, first, "launcher-console.log.1"), "older\n");
    const local = new LocalServers({
      root,
      cloud,
      secret: () => {
        throw new Error("No secrets needed");
      },
    });
    await local.initialize();
    await local.bindInstances([instance], instance.profileId);
    // Nothing is deleted: the capture and its rotation are moved, and the console still shows it.
    expect((await readdir(join(root, first))).sort()).toEqual([
      "launcher-logs",
      "launcher.json",
    ]);
    expect(
      await readFile(join(root, first, "launcher-logs", "console.log"), "utf8"),
    ).toBe("old output\n");
    expect(
      await readFile(
        join(root, first, "launcher-logs", "console.log.1"),
        "utf8",
      ),
    ).toBe("older\n");
    expect(local.consoleState(first).lines).toEqual(["old output"]);

    // The cloud refuses: preparation fails inside the first server's scope only.
    local.resume(first);
    const settled = () =>
      local.views([tenantId]).every((server) => !server.busy);
    while (!settled()) await new Promise((resolve) => setTimeout(resolve, 5));
    closeServerLog(first);
    const own = await readFile(
      join(root, first, "launcher-logs", "latest.log"),
      "utf8",
    );
    expect(own).toContain("[local] Preparation failed");
    expect(own).toContain("Initialization must not contact the cloud");
    expect(await readdir(join(root, second, "launcher-logs"))).toEqual([]);
    await local.shutdown();
    for (const id of ids) closeServerLog(id);
  } finally {
    setServerLogOpener(null);
    await rm(root, { recursive: true, force: true });
  }
});
