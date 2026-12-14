import { log } from "launcher/main/platform/logger.ts";
import { ApiTransport } from "launcher/main/account/api-transport.ts";
import type { SessionStore } from "launcher/main/account/session-store.ts";

const LOGOUT_TIMEOUT_MS = 3_000;

/**
 * Ends a stored session on the instance before its files are deleted, best effort: only at the API
 * origin that issued it, briefly, and never failing. Deleting the files signs out here either way.
 */
export async function endStoredSession(
  store: SessionStore,
  apiOrigin: string,
): Promise<void> {
  try {
    const api = new ApiTransport(apiOrigin, () => Promise.resolve());
    const saved = await store.read();
    if (saved?.apiOrigin !== api.origin) return;
    await api.request(
      "/auth/logout",
      { refreshToken: saved.refreshToken },
      undefined,
      { retry: false, timeoutMs: LOGOUT_TIMEOUT_MS },
    );
    log.info("auth", "Session ended on the removed instance");
  } catch (error) {
    log.info("auth", "Session not ended on the instance; removed here only", {
      error,
    });
  }
}
