import { describe, expect, test } from "bun:test";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import type { LocalServerView } from "launcher/shared/local-servers.ts";
import { overlayLocalRuntime } from "launcher/renderer/features/fleet/utils/fleet-servers.ts";

const server: LauncherServer = {
  id: "s1",
  name: "Survival",
  active: true,
  minecraftVersion: "1.21.8",
  bedrockSupport: false,
  updatedAt: "2026-01-10T12:00:00Z",
  link: null,
};

function local(running: boolean, paperReady: boolean): LocalServerView {
  return {
    id: "r1",
    earlier: false,
    serverId: "s1",
    name: "Survival",
    minecraftVersion: "1.21.8",
    ramMb: 2048,
    phase: "ready",
    progress: null,
    message: null,
    address: null,
    lanAddress: null,
    running,
    paperReady,
    linked: true,
    complete: true,
    busy: false,
    onlineSharing: false,
    sharing: { kind: "off" },
    pluginNotice: null,
  };
}

describe("overlayLocalRuntime", () => {
  test("leaves a server with no local runtime as the engine reports it", () => {
    expect(overlayLocalRuntime([server], [])).toEqual([server]);
  });

  test("a local server is online only once Paper is ready", () => {
    const [ready] = overlayLocalRuntime([server], [local(true, true)]);
    const [starting] = overlayLocalRuntime([server], [local(true, false)]);
    expect(ready.link?.status).toBe("online");
    expect(starting.link?.status).toBe("offline");
  });

  test("keeps the engine's metrics and takes the local version when there is no link yet", () => {
    const [row] = overlayLocalRuntime([server], [local(false, false)]);
    expect(row.link).toMatchObject({
      minecraftVersion: "1.21.8",
      onlinePlayers: null,
      status: "offline",
    });
  });
});
