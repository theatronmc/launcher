import { describe, expect, test } from "bun:test";
import { createTranslator } from "use-intl/core";
import en from "launcher/shared/i18n/en.json";
import it from "launcher/shared/i18n/it.json";
import { messagesFor } from "launcher/shared/i18n/translator.ts";

/*
 * The two catalogs are one contract: the same keys, and in every message the same ICU arguments
 * and rich-text tags, so a translation can neither drop a value nor break a control.
 */
interface Catalog {
  [key: string]: string | Catalog;
}

function flatten(catalog: Catalog, prefix = ""): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, value] of Object.entries(catalog)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === "string") out.set(path, value);
    else for (const [k, v] of flatten(value, path)) out.set(k, v);
  }
  return out;
}

/**
 * `{count}` and `{count, plural, …}` give `count`; `<eula>` gives `<eula>`. A plural or select
 * branch body (`other {items}`) is translated text, not an argument, so a brace after a selector
 * is skipped.
 */
function placeholders(message: string): string[] {
  const args = [
    ...message.matchAll(
      /(?<!(?:\b(?:zero|one|two|few|many|other|true|false)|=\d+)\s)\{\s*([A-Za-z_]\w*)\s*[,}]/g,
    ),
  ].map((match) => match[1]);
  const tags = [...message.matchAll(/<\/?([A-Za-z][\w-]*)>/g)].map(
    (match) => `<${match[1]}>`,
  );
  return [...new Set([...args, ...tags])].sort();
}

const english = flatten(en);
const italian = flatten(it);

describe("the en and it catalogs", () => {
  test("have the same keys", () => {
    expect({
      missingInItalian: [...english.keys()].filter((key) => !italian.has(key)),
      extraInItalian: [...italian.keys()].filter((key) => !english.has(key)),
    }).toEqual({ missingInItalian: [], extraInItalian: [] });
  });

  test("use the same arguments and tags in every message", () => {
    const drift = [...english]
      .filter(([key, message]) => {
        const translated = italian.get(key);
        return (
          translated !== undefined &&
          placeholders(message).join() !== placeholders(translated).join()
        );
      })
      .map(([key]) => key);
    expect(drift).toEqual([]);
  });

  test("leave no message empty", () => {
    for (const catalog of [english, italian])
      expect(
        [...catalog].filter(([, message]) => message.trim() === ""),
      ).toEqual([]);
  });

  test("use the typographic apostrophe, never an ASCII one next to ICU syntax", () => {
    for (const catalog of [english, italian])
      expect(
        [...catalog].filter(([, message]) => message.includes("'")),
      ).toEqual([]);
  });
});

describe.each([
  ["en", en],
  ["it", it],
] as const)("every %s message", (language, catalog) => {
  const translate = createTranslator({
    locale: language,
    messages: catalog,
    onError: (error) => {
      throw error;
    },
  });

  test("renders with no markup or ICU syntax left over", () => {
    const broken = [...flatten(catalog)].filter(([key, message]) => {
      const values: Record<string, unknown> = {};
      for (const name of placeholders(message))
        values[name.startsWith("<") ? name.slice(1, -1) : name] =
          name.startsWith("<") ? (chunks: string) => `[${chunks}]` : 1;
      const rendered = translate.markup(key as never, values as never);
      return /[<>{}]/.test(rendered);
    });
    expect(broken.map(([key]) => key)).toEqual([]);
  });
});

describe("the Italian fallback", () => {
  test("fills every key the Italian file lacks with its English message", () => {
    const merged = flatten(messagesFor("it"));
    expect([...english.keys()].filter((key) => !merged.has(key))).toEqual([]);
  });
});
