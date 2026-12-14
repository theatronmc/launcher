import {
  OFFERED_INTERFACE_LANGUAGES,
  type InterfaceLanguage,
} from "launcher/shared/core/interface-language.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";
import { Select } from "launcher/renderer/components/ui/select.tsx";
import { useLauncherIntl } from "launcher/renderer/i18n/use-launcher-intl.ts";
import type { InvokeLocked } from "launcher/renderer/types/launcher.ts";

/** Each language written in itself, so the picker reads the same whatever language is active. */
const NAMES: Record<InterfaceLanguage, MessageKey> = {
  en: "Language.english",
  it: "Language.italian",
};

/** Writes the account's language (`PATCH /auth/me`), so the web panel and its emails follow. */
export function LanguagePicker({
  language,
  busy,
  invokeLocked,
}: {
  language: InterfaceLanguage;
  busy: boolean;
  invokeLocked: InvokeLocked;
}) {
  const { t } = useLauncherIntl();
  return (
    <div className="border-border mt-6 flex items-center justify-between gap-4 border-t pt-4">
      <span id="launcher-language" className="text-muted-foreground text-sm">
        {t("Language.label")}
      </span>
      <Select
        value={language}
        disabled={busy}
        aria-labelledby="launcher-language"
        className="w-48"
        options={OFFERED_INTERFACE_LANGUAGES.map((offered) => ({
          value: offered,
          label: t(NAMES[offered]),
        }))}
        onValueChange={(next) => {
          const chosen = OFFERED_INTERFACE_LANGUAGES.find(
            (offered) => offered === next,
          );
          if (chosen)
            void invokeLocked({ kind: "setLanguage", language: chosen });
        }}
      />
    </div>
  );
}
