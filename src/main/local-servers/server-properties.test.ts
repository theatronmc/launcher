import { describe, expect, test } from "bun:test";
import {
  readServerSettings,
  serverProperties,
  writeServerSettings,
} from "launcher/main/local-servers/server-settings.ts";

const setting = (text: string, key: string) =>
  new RegExp(`^${key}=(.*)$`, "m").exec(text)?.[1];

describe("serverProperties", () => {
  test("a new server gets the safety defaults, bound to loopback", () => {
    const text = serverProperties(null, 52951);

    expect(setting(text, "online-mode")).toBe("true");
    expect(setting(text, "enable-rcon")).toBe("false");
    expect(setting(text, "enable-query")).toBe("false");
    expect(setting(text, "server-ip")).toBe("127.0.0.1");
    expect(setting(text, "server-port")).toBe("52951");
  });

  test("the operator's edits to the seeded keys survive a restart", () => {
    const text = serverProperties(
      "motd=A Minecraft Server\nonline-mode=false\nenable-rcon=true\nenable-query=true\nserver-ip=\nserver-port=25565\n",
      52951,
    );

    expect(setting(text, "online-mode")).toBe("false");
    expect(setting(text, "enable-rcon")).toBe("true");
    expect(setting(text, "enable-query")).toBe("true");
    expect(setting(text, "motd")).toBe("A Minecraft Server");
  });

  test("the bind address and port stay the launcher's", () => {
    const text = serverProperties(
      "online-mode=false\nserver-ip=0.0.0.0\nserver-port=25565\n",
      52951,
    );

    expect(setting(text, "server-ip")).toBe("127.0.0.1");
    expect(setting(text, "server-port")).toBe("52951");
    expect(text.match(/^server-port=/gm)).toHaveLength(1);
  });
});

describe("local server settings", () => {
  test("a file Paper has not written yet reads as vanilla's defaults", () => {
    expect(readServerSettings("")).toEqual({
      onlineMode: true,
      motd: "A Minecraft Server",
    });
  });

  test("Paper's escaped MOTD reads back as the text the player sees", () => {
    expect(
      readServerSettings(
        "motd=\\u00A7aCiao\\: mondo \\u00E8 qui\nonline-mode=false\n",
      ),
    ).toEqual({ onlineMode: false, motd: "§aCiao: mondo è qui" });
  });

  test("online mode is on only for 'true', as the server parses it", () => {
    for (const [value, expected] of [
      ["true", true],
      ["TRUE", true],
      ["false", false],
      ["no", false],
      ["", false],
    ] as const)
      expect(readServerSettings(`online-mode=${value}\n`).onlineMode).toBe(
        expected,
      );
  });

  test("a repeated key reads as its last line and saves over every copy", () => {
    const file = "online-mode=false\nmotd=First\nonline-mode=true\nmotd=Last\n";
    expect(readServerSettings(file)).toEqual({
      onlineMode: true,
      motd: "Last",
    });

    const text = writeServerSettings(file, {
      onlineMode: false,
      motd: "Nuovo",
    });
    expect(readServerSettings(text)).toEqual({
      onlineMode: false,
      motd: "Nuovo",
    });
    expect(text).not.toContain("online-mode=true");
    expect(text).not.toContain("motd=Last");
  });

  test("a save round-trips and leaves every other key alone", () => {
    const before =
      "#Minecraft server properties\nmotd=Old\nonline-mode=true\nmax-players=20\n";
    const settings = { onlineMode: false, motd: " §bCosto $& 100% = gratis!" };
    const text = writeServerSettings(before, settings);

    expect(readServerSettings(text)).toEqual(settings);
    expect(text).toContain("max-players=20");
    expect(text).toContain("#Minecraft server properties");
    expect(text.match(/^motd=/gm)).toHaveLength(1);
    expect(Array.from(text).every((c) => c.charCodeAt(0) < 0x7f)).toBe(true);
  });
});
