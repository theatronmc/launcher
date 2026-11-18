import { describe, expect, test } from "bun:test";
import { paperGlobalConfiguration } from "launcher/main/local-servers/server-settings.ts";

const GENERATED = `_version: 31
chunk-loading-basic:
  player-max-chunk-generate-rate: -1.0
proxies:
  bungee-cord:
    online-mode: true
  proxy-protocol: false
  velocity:
    enabled: false
    online-mode: true
    secret: ''
scoreboards:
  save-empty-scoreboard-teams: true
`;

describe("paperGlobalConfiguration", () => {
  test("a new server gets only the PROXY key, so Paper merges its defaults around it", () => {
    expect(paperGlobalConfiguration(null)).toBe(
      "proxies:\n  proxy-protocol: true\n",
    );
  });

  test("Paper's generated file changes on that one line", () => {
    expect(paperGlobalConfiguration(GENERATED)).toBe(
      GENERATED.replace("  proxy-protocol: false", "  proxy-protocol: true"),
    );
  });

  test("an already converted file is unchanged", () => {
    const converted = paperGlobalConfiguration(GENERATED);
    expect(paperGlobalConfiguration(converted)).toBe(converted);
  });

  test("a proxies block without the key gains it, never a second block", () => {
    const text = paperGlobalConfiguration(
      GENERATED.replace("  proxy-protocol: false\n", ""),
    );
    expect(text.match(/^proxies:/gm)).toHaveLength(1);
    expect(text).toContain("proxies:\n  proxy-protocol: true\n  bungee-cord:");
  });

  test("a file without a proxies block gets one appended", () => {
    expect(paperGlobalConfiguration("_version: 31\n")).toBe(
      "_version: 31\nproxies:\n  proxy-protocol: true\n",
    );
  });

  test("a nested key elsewhere is not mistaken for Paper's", () => {
    const text = `misc:\n  proxy-protocol: false\n${GENERATED}`;
    expect(paperGlobalConfiguration(text)).toStartWith(
      "misc:\n  proxy-protocol: false\n",
    );
  });

  test("Windows line endings are kept", () => {
    const text = paperGlobalConfiguration(GENERATED.replaceAll("\n", "\r\n"));
    expect(text).toContain(
      "proxies:\r\n  bungee-cord:\r\n    online-mode: true\r\n  proxy-protocol: true\r\n",
    );
  });
});
