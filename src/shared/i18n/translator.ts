import { createTranslator, type IntlConfig } from "use-intl/core";
import en from "launcher/shared/i18n/en.json";
import it from "launcher/shared/i18n/it.json";
import {
  withCatalogFallback,
  type InterfaceLanguage,
} from "launcher/shared/core/interface-language.ts";

/*
 * English is the source catalog and Italian its translation, in ICU message syntax. The renderer
 * and the main process read the same files, so a dialog raised by main and a button drawn by the
 * renderer speak from one source.
 */
export type Messages = typeof en;

type Paths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string
    ? `${Prefix}${K}`
    : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** Every message by its dotted path: a typo is a compile error, not a blank label. */
export type MessageKey = Paths<Messages>;
export type MessageValues = Record<string, string | number>;
export type Translate = (key: MessageKey, values?: MessageValues) => string;

const CATALOGS: Record<InterfaceLanguage, Messages> = {
  en,
  it: withCatalogFallback(it, en),
};

export function messagesFor(language: InterfaceLanguage): Messages {
  return CATALOGS[language];
}

/**
 * A missing key shows its path rather than throwing in the middle of a screen; the catalog test and
 * the typed keys keep that from shipping.
 */
export const missingMessageHandling: Pick<
  IntlConfig,
  "onError" | "getMessageFallback"
> = {
  onError: () => undefined,
  getMessageFallback: ({ namespace, key }) =>
    namespace ? `${namespace}.${key}` : key,
};

/** A translator without a React tree: the main process's, and the one tests render with. */
export function createLauncherTranslator(
  language: InterfaceLanguage,
): Translate {
  const translator = createTranslator({
    locale: language,
    messages: messagesFor(language),
    ...missingMessageHandling,
  });
  return (key, values) => translator(key as never, values as never);
}
