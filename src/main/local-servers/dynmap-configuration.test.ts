import { describe, expect, test } from "bun:test";
import { dynmapConfiguration } from "launcher/main/local-servers/dynmap-configuration.ts";

const setting = (text: string, key: string) =>
  new RegExp(`^${key}:\\s*(.*)$`, "m").exec(text)?.[1];

describe("dynmapConfiguration", () => {
  test("a new server gets Dynmap's stock file, bound to loopback", () => {
    const { text, staleTiles } = dynmapConfiguration(null, 52951);

    expect(staleTiles).toBe(false);
    expect(setting(text, "deftemplatesuffix")).toBe("hires");
    expect(setting(text, "use-generated-textures")).toBe("true");
    expect(setting(text, "webserver-bindaddress")).toBe("127.0.0.1");
    expect(setting(text, "webserver-port")).toBe("52951");
  });

  test("the launcher's old two-key stub is replaced and its tiles marked stale", () => {
    const { text, staleTiles } = dynmapConfiguration(
      "\nwebserver-bindaddress: 127.0.0.1\nwebserver-port: 63133\n",
      63133,
    );

    expect(staleTiles).toBe(true);
    expect(setting(text, "deftemplatesuffix")).toBe("hires");
    expect(setting(text, "webserver-port")).toBe("63133");
  });

  test("a full configuration keeps the operator's settings", () => {
    const { text, staleTiles } = dynmapConfiguration(
      "deftemplatesuffix: lowres\nwebserver-port: 8123\n",
      40000,
    );

    expect(staleTiles).toBe(false);
    expect(setting(text, "deftemplatesuffix")).toBe("lowres");
    expect(setting(text, "webserver-port")).toBe("40000");
    expect(setting(text, "webserver-bindaddress")).toBe("127.0.0.1");
  });
});
