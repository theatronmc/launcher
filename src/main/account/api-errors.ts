import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { t } from "launcher/main/platform/language.ts";
import { OAuthCancelled } from "launcher/main/account/native-oauth.ts";

/** The instance could not be reached, or answered that it is temporarily unavailable. */
export class TransportError extends Error {}

export class ApiError extends Error {
  /** `detail` is the engine's own wording of a refusal, already reduced to safe plain text. */
  constructor(
    readonly status: number,
    readonly detail?: string,
  ) {
    super(`API ${String(status)}`);
  }
}

const MAX_DETAIL_LENGTH = 200;

/**
 * The text of an engine error envelope (`error` is the exception's message or its response object,
 * whose `message` may be one string or a list), as one short plain line: control characters out,
 * whitespace collapsed, length capped. Undefined when there is nothing usable.
 */
export function engineMessage(body: unknown): string | undefined {
  if (typeof body !== "object" || body === null) return undefined;
  let text: unknown = (body as { error?: unknown }).error;
  if (typeof text === "object" && text !== null)
    text = (text as { message?: unknown }).message;
  if (Array.isArray(text))
    text = text.filter((part) => typeof part === "string").join("; ");
  if (typeof text !== "string") return undefined;
  const plain = text
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return undefined;
  return plain.length > MAX_DETAIL_LENGTH
    ? `${plain.slice(0, MAX_DETAIL_LENGTH - 1)}…`
    : plain;
}

/** The one message a failure may show: authored errors as worded, API statuses from the catalog. */
export function errorMessage(error: unknown): string {
  if (error instanceof OAuthCancelled || error instanceof AuthoredError)
    return error.message;
  if (error instanceof ApiError) {
    if (error.status === 401) return t("Main.errors.sessionExpired");
    if (error.status === 403 || error.status === 404)
      return t("Main.errors.noAccess");
    if (error.status === 409) return t("Main.errors.alreadyUsed");
    if (error.status === 429) return t("Main.errors.tooManyAttempts");
    if (error.status >= 400 && error.status < 500)
      return error.detail ?? t("Main.errors.refused");
  }
  return t("Main.errors.generic");
}
