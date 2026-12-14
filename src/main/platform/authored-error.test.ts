import { afterEach, describe, expect, test } from "bun:test";
import { createLauncherTranslator } from "launcher/shared/i18n/translator.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { setMainLanguage } from "launcher/main/platform/language.ts";

afterEach(() => setMainLanguage("en"));

describe("AuthoredError", () => {
  test("follows the main process's language", () => {
    setMainLanguage("it");
    expect(new AuthoredError("Main.local.notFound").message).toBe(
      "Server locale non trovato.",
    );
    setMainLanguage("en");
    expect(new AuthoredError("Main.local.notFound").message).toBe(
      "Local server not found.",
    );
    expect(createLauncherTranslator("it")("Language.italian")).toBe("Italiano");
  });

  test("carries an already worded message through unchanged", () => {
    expect(AuthoredError.worded("Already said").message).toBe("Already said");
  });
});
