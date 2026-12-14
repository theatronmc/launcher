import type { MessageKey, Translate } from "launcher/shared/i18n/translator.ts";

/** A failure the renderer raises itself, worded when shown so it follows the language. */
export class NoticeError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

/** What to show for a thrown value: our notice, main's already-translated message, or `fallback`. */
export function errorText(
  failure: unknown,
  t: Translate,
  fallback: MessageKey,
): string {
  if (failure instanceof NoticeError) return t(failure.key);
  return failure instanceof Error && failure.message
    ? failure.message
    : t(fallback);
}
