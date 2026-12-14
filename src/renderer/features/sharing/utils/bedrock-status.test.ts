import { describe, expect, test } from "bun:test";
import type { BedrockRuntimeStatus } from "launcher/shared/core/bedrock.ts";
import type { LauncherServer } from "launcher/shared/ipc.ts";
import { createLauncherTranslator } from "launcher/shared/i18n/translator.ts";
import { bedrockCardStatus } from "launcher/renderer/features/sharing/utils/bedrock-status.ts";

const english = createLauncherTranslator("en");
const cardStatus = (
  server: Parameters<typeof bedrockCardStatus>[0],
  running: boolean,
) => bedrockCardStatus(server, running, english);

const active: BedrockRuntimeStatus = {
  state: "active",
  geyserEnabled: true,
};

function server(
  bedrockSupport: boolean,
  link: Partial<NonNullable<LauncherServer["link"]>> | null = {},
): Pick<LauncherServer, "bedrockSupport" | "link"> {
  return {
    bedrockSupport,
    link:
      link === null
        ? null
        : {
            status: "online",
            onlinePlayers: 0,
            pluginVersion: "0.4.0",
            minecraftVersion: "1.21.8",
            tps: 20,
            lastSeenAt: null,
            bedrock: { state: "off" },
            bedrockRuntime: null,
            ...link,
          },
  };
}

describe("bedrockCardStatus", () => {
  test("off and not running Geyser says nothing", () => {
    expect(cardStatus(server(false), true)).toBeNull();
  });

  test("off while Geyser still runs asks for a restart", () => {
    expect(
      cardStatus(server(false, { bedrockRuntime: active }), true)?.text,
    ).toBe("Restart to apply");
  });

  test("the engine's cause words an unavailable plan", () => {
    const unavailable = (
      cause: "plugin-update" | "version-unknown" | "no-set",
    ) =>
      cardStatus(
        server(true, { bedrock: { state: "unavailable", reason: "x", cause } }),
        true,
      );
    expect(unavailable("plugin-update")).toEqual({
      text: "Plugin update required",
      warning: true,
    });
    expect(unavailable("no-set")).toEqual({
      text: "Not available on this version",
      warning: true,
    });
    expect(unavailable("version-unknown")).toEqual({
      text: "Turns on after the server’s first start",
      warning: false,
    });
  });

  test("on but stopped waits for the start", () => {
    expect(cardStatus(server(true), false)?.text).toBe(
      "Turns on when you start the server",
    );
  });

  test("on, running, no Geyser yet or a staged Set asks for a restart", () => {
    expect(cardStatus(server(true), true)?.text).toBe("Restart to apply");
    expect(
      cardStatus(
        server(true, {
          bedrockRuntime: { ...active, state: "restart-pending" },
        }),
        true,
      )?.text,
    ).toBe("Restart to apply");
  });

  test("degraded is a warning, active is active", () => {
    expect(
      cardStatus(
        server(true, { bedrockRuntime: { ...active, state: "degraded" } }),
        true,
      )?.warning,
    ).toBe(true);
    expect(
      cardStatus(server(true, { bedrockRuntime: active }), true)?.text,
    ).toBe("Active");
  });

  test("a running server not linked yet is waiting", () => {
    expect(cardStatus(server(true, { status: "offline" }), true)?.text).toBe(
      "Waiting for the server…",
    );
  });
});
