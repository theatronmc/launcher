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
