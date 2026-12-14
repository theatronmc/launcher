import { describe, expect, test } from "bun:test";
import { parseCommand } from "launcher/main/app/command.ts";

const runtimeId = "1ee0e0f5-5eb1-48f5-805e-bf63b810715a";

describe("parseCommand", () => {
  test("refuses a language the launcher does not offer", () => {
    expect(() =>
      parseCommand({ kind: "setLanguage", language: "fr" }),
    ).toThrow();
    expect(parseCommand({ kind: "setLanguage", language: "it" })).toEqual({
      kind: "setLanguage",
      language: "it",
    });
  });

  test("refuses a multi-line or oversized MOTD", () => {
    const update = (motd: string) => () =>
      parseCommand({
        kind: "updateLocalSettings",
        runtimeId,
        settings: { onlineMode: false, motd },
      });

    expect(update("Ciao")()).toEqual({
      kind: "updateLocalSettings",
      runtimeId,
      settings: { onlineMode: false, motd: "Ciao" },
    });
    expect(update("a\nb")).toThrow();
    expect(update("x".repeat(151))).toThrow();
  });

  test("refuses anything that is not a known command", () => {
    expect(() => parseCommand(null)).toThrow();
    expect(() => parseCommand({ kind: "nope" })).toThrow();
    expect(() => parseCommand({ kind: "state", extra: true })).toThrow();
  });
});

describe("parseCommand for instances", () => {
  const profileId = "7d1c2b9e-4f3a-4c6d-8e1f-2a3b4c5d6e7f";

  test("takes an address to discover or add, trimmed", () => {
    expect(
      parseCommand({ kind: "discoverInstance", address: " panel.example " }),
    ).toEqual({ kind: "discoverInstance", address: "panel.example" });
    expect(
      parseCommand({ kind: "addProfile", address: "https://panel.example" }),
    ).toEqual({ kind: "addProfile", address: "https://panel.example" });
  });

  test.each([
    { kind: "discoverInstance" },
    { kind: "discoverInstance", address: "" },
    { kind: "discoverInstance", address: "   " },
    { kind: "discoverInstance", address: 42 },
    { kind: "discoverInstance", address: "a\nb" },
    { kind: "addProfile", address: "x".repeat(2049) },
    { kind: "addProfile", address: "panel.example", profileId },
  ])("refuses the address in %j", (input) => {
    expect(() => parseCommand(input)).toThrow();
  });

  test("selects or removes a profile by its id only", () => {
    expect(parseCommand({ kind: "selectProfile", profileId })).toEqual({
      kind: "selectProfile",
      profileId,
    });
    expect(parseCommand({ kind: "removeProfile", profileId })).toEqual({
      kind: "removeProfile",
      profileId,
    });
    expect(() =>
      parseCommand({ kind: "selectProfile", profileId: "../x" }),
    ).toThrow();
    expect(() =>
      parseCommand({ kind: "removeProfile", profileId, address: "x" }),
    ).toThrow();
    expect(() => parseCommand({ kind: "listProfiles" })).toThrow();
  });
});
