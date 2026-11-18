import { describe, expect, test } from "bun:test";
import { localStatusKey } from "launcher/renderer/features/local-server/utils/local-status.ts";

describe("localStatusKey", () => {
  test("is online only once Paper is ready", () => {
    expect(
      localStatusKey({ phase: "ready", running: true, paperReady: false }),
    ).toBe("LocalServer.statusStarting");
    expect(
      localStatusKey({ phase: "ready", running: true, paperReady: true }),
    ).toBe("LocalServer.statusOnline");
  });

  test("says stopping before the process has exited", () => {
    expect(
      localStatusKey({ phase: "stopping", running: true, paperReady: true }),
    ).toBe("LocalServer.statusStopping");
  });

  test("is offline when no process runs", () => {
    expect(
      localStatusKey({ phase: "stopped", running: false, paperReady: false }),
    ).toBe("LocalServer.statusOffline");
  });
});
