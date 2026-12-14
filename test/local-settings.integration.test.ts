import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import {
  admittedBy,
  testInstance,
} from "launcher-test/fixtures/active-instance.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const instance = testInstance("http://localhost:3000");

const never = (): Promise<never> =>
  Promise.reject(new Error("Settings must not contact the cloud"));

async function withServer(
  cloud: RuntimeCloud,
  run: (local: LocalServers, id: string, directory: string) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), "launcher-settings-"));
  const id = crypto.randomUUID();
  const directory = join(root, id);
  try {
    await mkdir(directory);
    await writeFile(
      join(directory, "launcher.json"),
      JSON.stringify({
        ...admittedBy(instance),
        id,
        tenantId: crypto.randomUUID(),
        serverId: crypto.randomUUID(),
        name: "Regno",
        ramMb: 2048,
        target: { targetId: crypto.randomUUID() },
        eulaAcceptedAt: new Date().toISOString(),
        complete: true,
      }),
    );
    await writeFile(
      join(directory, "server.properties"),
      "#Minecraft server properties\nmax-players=20\nmotd=A Minecraft Server\nonline-mode=true\nserver-port=25565\n",
    );
    const local = new LocalServers({
      root,
      cloud,
      secret: () => {
        throw new Error("No secrets needed");
      },
    });
    await local.initialize();
    await local.bindInstances([instance], instance.profileId);
    await run(local, id, directory);
    await local.shutdown();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const cloud: RuntimeCloud = {
  authorize: never,
  admit: never,
  enrollment: never,
  extensions: never,
  link: never,
  publicAddressToken: never,
};

test("a stopped server's settings are saved into server.properties and nothing else moves", async () => {
  await withServer(cloud, async (local, id, directory) => {
    expect(await local.settings(id)).toEqual({
      onlineMode: true,
      motd: "A Minecraft Server",
    });

    expect(
      await local.updateSettings(id, {
        onlineMode: false,
        motd: "§aRegno è aperto",
      }),
    ).toEqual({ onlineMode: false, motd: "§aRegno è aperto" });

    const text = await readFile(join(directory, "server.properties"), "utf8");
    expect(text).toContain("online-mode=false\n");
    expect(text).toContain("motd=\\u00A7aRegno \\u00E8 aperto\n");
    expect(text).toContain("max-players=20\n");
    expect(text).toContain("server-port=25565\n");
    expect(await local.settings(id)).toEqual({
      onlineMode: false,
      motd: "§aRegno è aperto",
    });
  });
});

test("settings are refused while the server is starting, and the file is untouched", async () => {
  let release!: (error: Error) => void;
  const starting: RuntimeCloud = {
    ...cloud,
    // The start holds here, before any file is written.
    authorize: () =>
      new Promise((_, reject) => {
        release = reject;
      }),
  };
  await withServer(starting, async (local, id, directory) => {
    const before = await readFile(join(directory, "server.properties"), "utf8");
    local.resume(id);

    expect(
      await rejection(
        local.updateSettings(id, { onlineMode: false, motd: "Nuovo" }),
      ),
    ).toContain("Stop the server to change its settings.");
    expect(await readFile(join(directory, "server.properties"), "utf8")).toBe(
      before,
    );
    release(new Error("stop the start"));
  });
});
