import type {
  MessageKey,
  MessageValues,
} from "launcher/shared/i18n/translator.ts";
import { t } from "launcher/main/platform/language.ts";

/**
 * Safe, authored messages that may cross the native renderer boundary. Written as a catalog key,
 * worded in the launcher's language when raised; `key` stays for whoever needs the unworded form.
 */
export class AuthoredError extends Error {
  constructor(
    readonly key: MessageKey,
    values?: MessageValues,
    options?: ErrorOptions,
  ) {
    super(t(key, values), options);
  }

  /** An error whose text is already worded: a message kept from an earlier failure. */
  static worded(message: string, options?: ErrorOptions): AuthoredError {
    return new AuthoredError("Main.errors.worded", { message }, options);
  }
}
