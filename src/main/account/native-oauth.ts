import { createServer } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { configuredOrigin } from "launcher/main/instance/origins.ts";
import { log } from "launcher/main/platform/logger.ts";
import { t } from "launcher/main/platform/language.ts";
import type { MessageKey } from "launcher/shared/i18n/translator.ts";

/** The browser sign-in ended without an account; worded from the catalog like every authored error. */
export class OAuthCancelled extends Error {
  constructor(readonly key: MessageKey) {
    super(t(key));
  }
}
export interface OAuthGrant {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}

/** Provider credentials stay in the system browser; only a PKCE-bound code returns to loopback. */
export class NativeOAuth {
  private stop: (() => void) | null = null;
  constructor(
    apiOrigin: string,
    private readonly openBrowser: (url: string) => Promise<unknown>,
  ) {
    configuredOrigin(apiOrigin);
  }
  cancel() {
    this.stop?.();
  }
  /**
   * Sign in through the web sign-in page: the password check and the provider buttons all live in
   * the browser. The page asks the engine for a code bound to this attempt's PKCE challenge and
   * sends it to the same loopback listener.
   */
  authorizeInBrowser(panelOrigin: string): Promise<OAuthGrant> {
    const origin = configuredOrigin(panelOrigin);
    return this.run(origin, (query) => {
      const start = new URL("/login", origin);
      for (const [key, value] of Object.entries(query))
        start.searchParams.set(key, value);
      return start.href;
    });
  }
  private run(
    panelOrigin: string,
    startUrl: (query: Record<string, string>) => string,
  ): Promise<OAuthGrant> {
    if (this.stop)
      return Promise.reject(new Error("An OAuth attempt is already active"));
    const codeVerifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256")
      .update(codeVerifier)
      .digest("base64url");
    const state = randomBytes(32).toString("base64url");
    return new Promise((resolve, reject) => {
      let redirectUri = "";
      let finished = false;
      const server = createServer((req, res) => {
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'none'; frame-ancestors 'none'",
        );
        let url: URL;
        try {
          url = new URL(req.url ?? "/", "http://127.0.0.1");
        } catch {
          res.writeHead(400);
          res.end(t("Main.errors.invalidRequest"));
          return;
        }
        const received = url.searchParams.get("state") ?? "";
        const validState =
          Buffer.byteLength(received) === Buffer.byteLength(state) &&
          timingSafeEqual(Buffer.from(received), Buffer.from(state));
        if (
          req.method !== "GET" ||
          !redirectUri ||
          req.headers.host !== new URL(redirectUri).host ||
          url.pathname !== "/oauth/callback" ||
          !validState ||
          (req.url?.length ?? 0) > 2048
        ) {
          res.writeHead(400);
          res.end(t("Main.errors.invalidRequest"));
          return;
        }
        const code = url.searchParams.get("code");
        if (
          url.searchParams.has("error") ||
          !code ||
          !/^[\w-]{32,128}$/.test(code)
        ) {
          // Back to the web sign-in page, which says so in a toast.
          res.writeHead(302, {
            Location: `${panelOrigin}/login?launcher=failed`,
          });
          res.end();
          finish(new OAuthCancelled("Main.oauth.notCompleted"));
          return;
        }
        res.writeHead(302, {
          Location: `${panelOrigin}/login?launcher=signed-in`,
        });
        res.end();
        finish(undefined, { code, codeVerifier, redirectUri });
      });
      const finish = (error?: Error, grant?: OAuthGrant) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        this.stop = null;
        server.close();
        server.closeAllConnections();
        if (error) reject(error);
        else if (grant) resolve(grant);
      };
      const timeout = setTimeout(() => {
        finish(new OAuthCancelled("Main.oauth.timedOut"));
      }, 10 * 60_000);
      this.stop = () => {
        finish(new OAuthCancelled("Main.oauth.cancelled"));
      };
      server.on("error", () => {
        finish(new Error("Cannot open native login callback"));
      });
      server.listen(0, "127.0.0.1", () => {
        const address = server.address();
        if (finished) {
          server.close();
          server.closeAllConnections();
          return;
        }
        if (!address || typeof address === "string") return;
        redirectUri = `http://127.0.0.1:${String(address.port)}/oauth/callback`;
        const start = startUrl({
          desktop_redirect_uri: redirectUri,
          desktop_code_challenge: challenge,
          desktop_state: state,
        });
        void this.openBrowser(start).catch((error: unknown) => {
          log.error("auth", "Could not open the system browser for sign-in", {
            error,
          });
          finish(new Error("Cannot open OAuth browser"));
        });
      });
    });
  }
}
