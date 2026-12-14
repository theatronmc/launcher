import { NativeOAuth } from "launcher/main/account/native-oauth.ts";

/**
 * The system browser's half of the launcher's browser sign-in, played over HTTP.
 *
 * What the web sign-in page does for a real visitor: sign in on the engine, ask it to authorize
 * the desktop sign-in for that session, and follow the loopback URL it answers with. The launcher
 * side stays real — the `NativeOAuth` loopback listener, PKCE and state check, and the code
 * exchange. The engine must run with the captcha check off (no `RECAPTCHA_SECRET_KEY`), as every
 * test engine does.
 *
 * `as(email, password)` chooses who the "browser" signs in as for the next attempt. A refused
 * sign-in is reported to the loopback as an error, the way closing a failed attempt would end it,
 * so the launcher answers instead of waiting out its ten-minute timeout.
 */
export function webSignIn(engineOrigin: string) {
  let account: { email: string; password: string } | null = null;

  const oauth = new NativeOAuth(engineOrigin, async (href) => {
    const params = new URL(href).searchParams;
    const redirectUri = params.get("desktop_redirect_uri") ?? "";
    const state = params.get("desktop_state") ?? "";
    const fail = async () => {
      const url = new URL(redirectUri);
      url.searchParams.set("error", "web_sign_in_failed");
      url.searchParams.set("state", state);
      await (await fetch(url, { redirect: "manual" })).text();
    };
    if (!account) throw new Error("webSignIn: call as(email, password) before signing in");

    const login = await fetch(new URL("/auth/login", engineOrigin), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(account),
    });
    if (!login.ok) return fail();
    const { accessToken } = (await login.json()) as { accessToken: string };

    const authorized = await fetch(new URL("/auth/oauth/desktop/authorize", engineOrigin), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        redirectUri,
        codeChallenge: params.get("desktop_code_challenge"),
        state,
      }),
    });
    if (!authorized.ok) return fail();
    const { callbackUrl } = (await authorized.json()) as { callbackUrl: string };
    // The loopback answers with a redirect back to the web sign-in page; a browser would follow it.
    await (await fetch(callbackUrl, { redirect: "manual" })).text();
  });

  return {
    oauth,
    as(email: string, password: string) {
      account = { email, password };
    },
  };
}
