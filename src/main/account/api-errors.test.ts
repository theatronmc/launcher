import { afterEach, describe, expect, test } from "bun:test";
import { setMainLanguage } from "launcher/main/platform/language.ts";
import {
  ApiError,
  engineMessage,
  errorMessage,
} from "launcher/main/account/api-errors.ts";

afterEach(() => setMainLanguage("en"));

describe("engineMessage", () => {
  test("reads a string error", () => {
    expect(
      engineMessage({ statusCode: 402, error: "Plan limit reached" }),
    ).toBe("Plan limit reached");
  });

  test("reads the message of a response object", () => {
    expect(
      engineMessage({
        statusCode: 402,
        code: "plan-limit",
        error: { code: "plan-limit", message: "The plan allows 3 servers." },
      }),
    ).toBe("The plan allows 3 servers.");
  });

  test("joins a list of validation messages", () => {
    expect(
      engineMessage({ error: { message: ["name too short", "ram invalid"] } }),
    ).toBe("name too short; ram invalid");
  });

  test("strips control characters and collapses whitespace", () => {
    expect(
      engineMessage({ error: "Too\u0000 many\u001b[31m\n\n  servers‮" }),
    ).toBe("Too many [31m servers");
  });

  test("caps the length", () => {
    const text = engineMessage({ error: "x".repeat(500) });
    expect(text).toHaveLength(200);
    expect(text?.endsWith("…")).toBe(true);
  });

  test("has nothing to say without usable text", () => {
    expect(engineMessage(undefined)).toBeUndefined();
    expect(engineMessage("Plan limit")).toBeUndefined();
    expect(engineMessage({ error: {} })).toBeUndefined();
    expect(engineMessage({ error: { message: 3 } })).toBeUndefined();
    expect(engineMessage({ error: " \u0007 " })).toBeUndefined();
  });
});

describe("errorMessage", () => {
  test("keeps the mapped statuses", () => {
    expect(errorMessage(new ApiError(401, "ignored"))).toBe(
      "Your session expired or the credentials are invalid. Sign in again.",
    );
    expect(errorMessage(new ApiError(409))).toContain("already used");
  });

  test("shows the engine's wording of a refusal it cannot map", () => {
    expect(errorMessage(new ApiError(402, "Plan limit reached"))).toBe(
      "Plan limit reached",
    );
  });

  test("falls back to a neutral refusal when the engine said nothing usable", () => {
    expect(errorMessage(new ApiError(402))).toBe(
      "The Theatron instance refused this request.",
    );
    setMainLanguage("it");
    expect(errorMessage(new ApiError(400))).toBe(
      "L’istanza Theatron ha rifiutato la richiesta.",
    );
  });

  test("keeps the connection hint for server errors and unknown failures", () => {
    expect(errorMessage(new ApiError(500, "boom"))).toContain(
      "Check your connection",
    );
    expect(errorMessage(new Error("socket"))).toContain(
      "Check your connection",
    );
  });
});
