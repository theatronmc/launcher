import { useEffect, type ReactNode } from "react";
import { IntlProvider } from "use-intl";
import type { InterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import {
  messagesFor,
  missingMessageHandling,
} from "launcher/shared/i18n/translator.ts";

export function LanguageProvider({
  language,
  children,
}: {
  language: InterfaceLanguage;
  children: ReactNode;
}) {
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  return (
    <IntlProvider
      locale={language}
      messages={messagesFor(language)}
      {...missingMessageHandling}
    >
      {children}
    </IntlProvider>
  );
}
