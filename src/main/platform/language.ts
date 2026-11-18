import {
  DEFAULT_INTERFACE_LANGUAGE,
  type InterfaceLanguage,
} from "launcher/shared/core/interface-language.ts";
import {
  createLauncherTranslator,
  type Translate,
} from "launcher/shared/i18n/translator.ts";

/**
 * The language the main process words its dialogs, menus and errors in. The client sets it from
 * the same resolution the renderer follows (`LauncherState.language`), so a message raised here and
 * a label drawn there never disagree. English until something says otherwise.
 */
let current: InterfaceLanguage = DEFAULT_INTERFACE_LANGUAGE;
let translate: Translate = createLauncherTranslator(current);

/** Returns whether the language changed. */
export function setMainLanguage(language: InterfaceLanguage): boolean {
  if (language === current) return false;
  current = language;
  translate = createLauncherTranslator(language);
  return true;
}

/** Reads a catalog message in the current language. */
export const t: Translate = (key, values) => translate(key, values);
