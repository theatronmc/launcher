import { describe, expect, test } from "bun:test";
import {
  DEFAULT_INTERFACE_LANGUAGE,
  interfaceLanguageFormatLocale,
  isInterfaceLanguage,
  resolveInterfaceLanguage,
  withCatalogFallback,
} from "launcher/shared/core/interface-language.ts";

describe("resolveInterfaceLanguage", () => {
  test("prefers the account over the system", () => {
    expect(resolveInterfaceLanguage({ account: "it", system: ["en-US"] })).toBe(
      "it",
    );
  });

  test("takes the first system tag whose primary subtag is offered", () => {
    expect(resolveInterfaceLanguage({ system: ["fr-FR", "IT_ch", "en"] })).toBe(
      "it",
    );
  });

  test("falls back to English for unknown values", () => {
    expect(resolveInterfaceLanguage({ account: "xx", system: ["fr"] })).toBe(
      DEFAULT_INTERFACE_LANGUAGE,
    );
    expect(resolveInterfaceLanguage({})).toBe("en");
  });

  test("skips languages outside the offered set", () => {
    expect(resolveInterfaceLanguage({ account: "it", offered: ["en"] })).toBe(
      "en",
    );
  });
});

describe("language helpers", () => {
  test("isInterfaceLanguage narrows known codes only", () => {
    expect(isInterfaceLanguage("it")).toBe(true);
    expect(isInterfaceLanguage("IT")).toBe(false);
    expect(isInterfaceLanguage(null)).toBe(false);
  });

  test("formats with a region-specific locale", () => {
    expect(interfaceLanguageFormatLocale("en")).toBe("en-US");
    expect(interfaceLanguageFormatLocale("it")).toBe("it-IT");
  });
});

describe("withCatalogFallback", () => {
  const source = { a: "A", nested: { b: "B", c: "C" } };

  test("fills missing keys from the source", () => {
    expect(withCatalogFallback({ nested: { b: "bb" } }, source)).toEqual({
      a: "A",
      nested: { b: "bb", c: "C" },
    });
  });

  test("ignores keys the source lacks and wrong-typed values", () => {
    expect(withCatalogFallback({ a: 1, extra: "x" }, source)).toEqual(source);
  });
});
