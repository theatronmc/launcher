import { useMemo, type ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  interfaceLanguageFormatLocale,
  type InterfaceLanguage,
} from "launcher/shared/core/interface-language.ts";
import type { MessageKey, Translate } from "launcher/shared/i18n/translator.ts";

declare module "use-intl" {
  interface AppConfig {
    Locale: InterfaceLanguage;
  }
}

type Chunks = (chunks: ReactNode) => ReactNode;

/**
 * The renderer's one way to read copy: `t` for a plain message, `rich` for a sentence that holds
 * a control (one sentence, one message), and the `Intl` locale for numbers and dates.
 */
export function useLauncherIntl() {
  const translations = useTranslations();
  const language = useLocale();
  return useMemo(() => {
    const t: Translate = (key, values) =>
      translations(key as never, values as never);
    const rich = (
      key: MessageKey,
      values: Record<string, string | number | Chunks>,
    ) => translations.rich(key as never, values as never);
    return {
      language,
      locale: interfaceLanguageFormatLocale(language),
      t,
      rich,
    };
  }, [translations, language]);
}
