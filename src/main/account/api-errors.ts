import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { t } from "launcher/main/platform/language.ts";
import { OAuthCancelled } from "launcher/main/account/native-oauth.ts";

/** The instance could not be reached, or answered that it is temporarily unavailable. */
export class TransportError extends Error {}

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`API ${String(status)}`);
  }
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
  }
  return t("Main.errors.generic");
}
