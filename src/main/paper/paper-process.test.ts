import { describe, expect, test } from "bun:test";
import { validatePaperCommand } from "launcher/main/paper/paper-process.ts";

describe("validatePaperCommand", () => {
  test("trims the command and drops a leading slash", () => {
    expect(validatePaperCommand("  /say hello ")).toBe("say hello");
  });

  test("refuses anything that could carry a second command", () => {
    for (const input of [
      "say hi\nstop",
      "say hi\rstop",
      "say\u0000bad",
      "say\u009fbad",
      "say hi stop",
      "say hi stop",
      "x".repeat(1025),
    ])
      expect(() => validatePaperCommand(input)).toThrow("single command");
  });

  test("refuses an empty command", () => {
    expect(() => validatePaperCommand(" / ")).toThrow("Enter a command");
  });
});
