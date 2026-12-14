/** Every language the engine stores and the launcher's catalogs carry. English is the source. */
export const INTERFACE_LANGUAGES = ["en", "it"] as const;
export type InterfaceLanguage = (typeof INTERFACE_LANGUAGES)[number];

export const DEFAULT_INTERFACE_LANGUAGE: InterfaceLanguage = "en";

/** The languages the launcher may resolve to and offer in its picker. */
export const OFFERED_INTERFACE_LANGUAGES: readonly InterfaceLanguage[] = [
  "en",
  "it",
];

export function isInterfaceLanguage(
  value: unknown,
): value is InterfaceLanguage {
  return (
    typeof value === "string" &&
    (INTERFACE_LANGUAGES as readonly string[]).includes(value)
  );
}

export interface InterfaceLanguageInputs {
  /** The signed-in account's language, when one is known. */
  account?: string | null;
  /** The operating system's preferred languages, most preferred first (BCP 47 tags). */
  system?: readonly string[];
  /** Defaults to `OFFERED_INTERFACE_LANGUAGES`. */
  offered?: readonly InterfaceLanguage[];
}

/**
 * Account, then the first system language whose primary subtag is offered, then English. A value
 * outside the offered set is skipped rather than thrown on, so an exotic system tag still renders
 * a screen.
 */
export function resolveInterfaceLanguage(
  inputs: InterfaceLanguageInputs,
): InterfaceLanguage {
  const offered = inputs.offered ?? OFFERED_INTERFACE_LANGUAGES;
  const pick = (value: string | null | undefined): InterfaceLanguage | null =>
    isInterfaceLanguage(value) && offered.includes(value) ? value : null;

  const chosen = pick(inputs.account);
  if (chosen) return chosen;
  for (const tag of inputs.system ?? []) {
    const language = pick(primarySubtag(tag));
    if (language) return language;
  }
  return DEFAULT_INTERFACE_LANGUAGE;
}

/** `it-CH` becomes `it`, `EN_us` becomes `en`. */
function primarySubtag(tag: string): string {
  return tag.trim().split(/[-_]/)[0]?.toLowerCase() ?? "";
}

const FORMAT_LOCALES = { en: "en-US", it: "it-IT" } as const satisfies Record<
  InterfaceLanguage,
  string
>;

export type FormatLocale = (typeof FORMAT_LOCALES)[InterfaceLanguage];

/** The `Intl` locale a language formats dates and numbers with. */
export function interfaceLanguageFormatLocale(
  language: InterfaceLanguage,
): FormatLocale {
  return FORMAT_LOCALES[language];
}

/**
 * A translated catalog with the source's shape: every key the translation lacks takes the source's
 * string, so a missing translation renders in English, never as its key.
 */
export function withCatalogFallback<T>(translation: unknown, source: T): T {
  if (!isCatalog(source))
    return (typeof translation === "string" ? translation : source) as T;
  const merged: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    merged[key] = withCatalogFallback(
      isCatalog(translation) ? translation[key] : undefined,
      value,
    );
  }
  return merged as T;
}

function isCatalog(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
