import { describe, expect, test } from "bun:test";
import {
  configuredOrigin,
  enteredOrigin,
  isRelayEndpoint,
  relayEndpoint,
  serverUrl,
} from "launcher/main/instance/origins.ts";

describe("configuredOrigin", () => {
  test("accepts HTTPS and loopback HTTP origins", () => {
    expect(configuredOrigin("https://example.org")).toBe("https://example.org");
    expect(configuredOrigin("http://localhost:3000")).toBe(
      "http://localhost:3000",
    );
  });

  test.each([
    "http://example.org",
    "https://user:pass@example.org",
    "https://example.org/path",
    "https://example.org/?q=1",
    "https://example.org/#fragment",
  ])("rejects %s", (value) => {
    expect(() => configuredOrigin(value)).toThrow();
  });
});

describe("relayEndpoint", () => {
  test("parses host and port", () => {
    expect(relayEndpoint("Relay.Example.org:443")).toEqual({
      host: "relay.example.org",
      port: 443,
      text: "relay.example.org:443",
    });
  });

  test.each(["relay.example.org", "relay.example.org:0", "relay:70000"])(
    "rejects %s",
    (value) => {
      expect(() => relayEndpoint(value)).toThrow();
      expect(isRelayEndpoint(value)).toBe(false);
    },
  );
});

describe("serverUrl", () => {
  const id = "3f2b8a4e-9c1d-4e7a-8b6f-2d5c9e1a7b30";

  test("builds the server overview URL", () => {
    expect(serverUrl("https://example.org", id)).toBe(
      `https://example.org/workspace/servers/${id}/overview`,
    );
  });

  test("rejects an id that is not a UUID", () => {
    expect(() => serverUrl("https://example.org", "../x")).toThrow();
  });
});

describe("enteredOrigin", () => {
  test.each([
    ["theatron.example.org", "https://theatron.example.org"],
    [
      "https://panel.example/workspace/servers/1?x=1#y",
      "https://panel.example",
    ],
    ["  HTTPS://Panel.Example:8443/  ", "https://panel.example:8443"],
    ["localhost:3001", "http://localhost:3001"],
    ["http://127.0.0.1:3001/x", "http://127.0.0.1:3001"],
    ["https://localhost:3001", "https://localhost:3001"],
  ])("keeps only the origin of %j", (input, origin) => {
    expect(enteredOrigin(input)).toMatchObject({ ok: true, origin });
  });

  test.each([
    ["", "invalid-address"],
    ["two words", "invalid-address"],
    ["https://", "invalid-address"],
    ["ftp://example.org", "unsupported-scheme"],
    ["https://u:p@example.org", "credentials-in-address"],
    ["http://example.org", "insecure-origin"],
  ])("refuses %j as %s", (input, code) => {
    expect(enteredOrigin(input)).toMatchObject({
      ok: false,
      problem: { code },
    });
  });
});
