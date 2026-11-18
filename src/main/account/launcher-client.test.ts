import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { LauncherCommand } from "launcher/shared/ipc.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import type { SavedSession } from "launcher/main/account/session-store.ts";
import { setMainLanguage } from "launcher/main/platform/language.ts";

const KINDS = new Set<string>(["state", "setLanguage"]);

function parseCommand(input: unknown): LauncherCommand {
  if (
    typeof input === "object" &&
    input !== null &&
    "kind" in input &&
    typeof input.kind === "string" &&
    KINDS.has(input.kind)
  )
    return input as LauncherCommand;
  throw new Error("Invalid request.");
}

describe("the launcher client's language", () => {
  const realFetch = globalThis.fetch;
  const calls: { method: string; path: string; body?: unknown }[] = [];
  let profileLocale: string;
  let tokenLocale: string | null;

  beforeEach(() => {
    calls.length = 0;
    profileLocale = "en";
    tokenLocale = "en";
    const handle = (input: string, init?: RequestInit): Response => {
      const path = new URL(input).pathname;
      const method = init?.method ?? "GET";
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : undefined;
      calls.push({ method, path, body });
      const json = (value: unknown) =>
        new Response(JSON.stringify(value), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      if (path === "/auth/refresh")
        return json({
          accessToken: "access",
          refreshToken: "refresh",
          locale: tokenLocale,
        });
      if (path === "/auth/me" && method === "GET")
        return json({ sub: "user-1", email: "a@b.c", role: "MEMBER" });
      if (path === "/auth/me" && method === "PATCH") {
        profileLocale = (body as { locale: string }).locale;
        return json({ locale: profileLocale });
      }
      if (path === "/auth/me/profile") return json({ locale: profileLocale });
      if (path === "/auth/me/detected-locale") {
        profileLocale = (body as { locale: string }).locale;
        return json({ locale: profileLocale });
      }
      if (path === "/api/tenants") return json({ items: [], total: 0 });
      return new Response("{}", { status: 404 });
    };
    globalThis.fetch = ((input: string, init?: RequestInit) =>
      Promise.resolve(handle(input, init))) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    setMainLanguage("en");
  });

  function client(system: string[]) {
    let saved: SavedSession | null = {
      apiOrigin: "http://localhost:3000",
      refreshToken: "refresh",
      tenantId: null,
    };
    return new LauncherClient({
      config: {
        apiOrigin: "http://localhost:3000",
        panelOrigin: "http://localhost:3001",
      },
      store: {
        read: () => Promise.resolve(saved),
        write: (value) => {
          saved = value;
          return Promise.resolve();
        },
        clear: () => {
          saved = null;
          return Promise.resolve();
        },
        setAside: () => {
          saved = null;
          return Promise.resolve();
        },
      },
      parseCommand,
      openExternal: () => Promise.resolve(),
      languageHooks: { system: () => system },
    });
  }

  it("speaks the system's language until an account says otherwise", () => {
    expect(client(["it-IT"]).language()).toBe("it");
    expect(client(["en-US"]).language()).toBe("en");
  });

  it("follows the signed-in account, not the system, and says so in every state", async () => {
    const launcher = client(["it-IT"]);
    const result = await launcher.invoke({ kind: "state" });
    expect(result.ok).toBe(true);
    expect(result.state.user?.id).toBe("user-1");
    expect(result.state.language).toBe("en");
    expect(calls.some((c) => c.path === "/auth/me/profile")).toBe(true);
    // The account chose English: nothing is recorded from the system.
    expect(calls.some((c) => c.path === "/auth/me/detected-locale")).toBe(
      false,
    );
  });

  it("records the detected system language for an account that never chose one", async () => {
    tokenLocale = null;
    profileLocale = "en";
    const launcher = client(["it-IT"]);
    const result = await launcher.invoke({ kind: "state" });
    expect(calls.find((c) => c.path === "/auth/me/detected-locale")).toEqual({
      method: "PUT",
      path: "/auth/me/detected-locale",
      body: { locale: "it" },
    });
    expect(result.state.language).toBe("it");
  });

  it("the picker writes the account and the launcher follows", async () => {
    const launcher = client(["en-US"]);
    await launcher.invoke({ kind: "state" });
    const result = await launcher.invoke({
      kind: "setLanguage",
      language: "it",
    });
    expect(result.ok).toBe(true);
    expect(
      calls.find((c) => c.method === "PATCH" && c.path === "/auth/me")?.body,
    ).toEqual({ locale: "it" });
    expect(result.state.language).toBe("it");
  });

  it("words its own errors in the language it speaks", async () => {
    const launcher = client(["it-IT"]);
    const failed = await launcher.invoke({ kind: "nope" });
    expect(failed.ok).toBe(false);
    // Signed out, so the system language: Italian.
    expect(!failed.ok && failed.message).toBe("Richiesta non valida.");
  });
});
