import type { AuthUser, Session } from "launcher/shared/core/auth.ts";
import {
  isInterfaceLanguage,
  resolveInterfaceLanguage,
  type InterfaceLanguage,
} from "launcher/shared/core/interface-language.ts";
import type { LauncherState } from "launcher/shared/ipc.ts";
import { log } from "launcher/main/platform/logger.ts";
import { ApiError, TransportError } from "launcher/main/account/api-errors.ts";
import {
  ApiTransport,
  type ApiRequest,
} from "launcher/main/account/api-transport.ts";
import type { OAuthGrant } from "launcher/main/account/native-oauth.ts";
import type {
  SavedSession,
  SessionStore,
} from "launcher/main/account/session-store.ts";
import {
  fetchFleet,
  fetchTenants,
} from "launcher/main/account/workspace-api.ts";

/** What `refresh` and the desktop exchange answer with besides the tokens. */
type SessionTokens = Session & { locale?: string | null };

export interface AccountSessionOptions {
  apiOrigin: string;
  store: SessionStore;
  pageSize: number;
  /** The operating system's preferred languages, most preferred first. */
  systemLanguages?: () => readonly string[];
  /** Called as the session is dropped, before any state is cleared. */
  onForget: () => void;
}

export const emptyState = (): LauncherState => ({
  language: "en",
  user: null,
  tenants: [],
  selectedTenantId: null,
  servers: [],
  totalServers: 0,
  localServers: [],
  localElsewhere: 0,
  localNotice: null,
  localOptions: null,
  localConsole: null,
  connection: "connected",
  profiles: [],
  activeProfileId: null,
  defaultInstance: null,
  profilesWarning: null,
});

/**
 * The signed-in account: its tokens, the stored session, the workspaces and servers it can see,
 * and the language it speaks. Operations on it are serialized by the caller.
 */
export class AccountSession {
  state: LauncherState = emptyState();
  readonly request: ApiRequest;
  private readonly api: ApiTransport;
  private readonly store: SessionStore;
  private readonly pageSize: number;
  private readonly systemLanguages: () => readonly string[];
  private readonly onForget: () => void;
  private restored = false;
  /** The signed-in account's stored Interface Language; null before sign-in or when never set. */
  private accountLocale: string | null = null;
  /** The engine said this account never chose a language: detection from the system may set one. */
  private localeUnset = false;

  constructor(options: AccountSessionOptions) {
    this.store = options.store;
    this.pageSize = options.pageSize;
    this.systemLanguages = options.systemLanguages ?? (() => []);
    this.onForget = options.onForget;
    this.api = new ApiTransport(options.apiOrigin, (refreshToken) =>
      this.refresh(refreshToken),
    );
    this.request = this.api.request;
  }

  get tokens(): Session | null {
    return this.api.tokens;
  }

  /** Whether an account is signed in. Read after an `await`, where a held `tokens` check may be stale. */
  isSignedIn(): boolean {
    return this.api.tokens !== null && this.state.user !== null;
  }

  /**
   * The language the launcher speaks: the signed-in account's, else the first of the OS's
   * languages that is offered, else English. The one resolution the renderer follows too.
   */
  language(): InterfaceLanguage {
    return resolveInterfaceLanguage({
      account: this.state.user ? this.accountLocale : null,
      system: this.systemLanguages(),
    });
  }

  clearFleet(): void {
    this.state.servers = [];
    this.state.totalServers = 0;
    this.state.selectedTenantId = null;
  }

  /**
   * Leaves the instance without signing out: the stored session stays for the next time, the
   * tokens and account held in memory go, and nothing more is sent.
   */
  close(): void {
    this.api.close();
    this.state = emptyState();
    this.accountLocale = null;
    this.localeUnset = false;
    this.restored = true;
  }

  async forget(): Promise<void> {
    this.onForget();
    this.api.tokens = null;
    this.state = emptyState();
    this.accountLocale = null;
    this.localeUnset = false;
    this.restored = true;
    await this.store.clear();
  }

  /** Saves the refresh token with the last verified account authority; drops the session if it cannot. */
  async persist(tokens: Session): Promise<void> {
    if (
      typeof tokens.accessToken !== "string" ||
      typeof tokens.refreshToken !== "string"
    )
      throw new Error("Invalid session response");
    this.api.tokens = tokens;
    try {
      await this.store.write({
        apiOrigin: this.api.origin,
        refreshToken: tokens.refreshToken,
        tenantId: this.state.selectedTenantId,
        locale: this.accountLocale,
        ...(this.state.user
          ? {
              authority: { user: this.state.user, tenants: this.state.tenants },
            }
          : {}),
      });
    } catch (error) {
      try {
        await this.revoke(tokens.refreshToken);
      } catch {
        // Best effort; never retain a session we cannot secure.
      }
      await this.forget();
      throw error;
    }
  }

  async persistCurrent(): Promise<void> {
    if (this.tokens) await this.persist(this.tokens);
  }

  async refresh(refreshToken: string): Promise<void> {
    const tokens = await this.request<SessionTokens>(
      "/auth/refresh",
      { refreshToken },
      undefined,
      { retry: false },
    );
    this.noteTokenLocale(tokens);
    await this.persist(tokens);
  }

  /** Ends a refresh token on the instance. */
  revoke(refreshToken: string): Promise<void> {
    return this.request("/auth/logout", { refreshToken }, undefined, {
      retry: false,
    });
  }

  /** The tokens carry the account's language, or null when it never chose one. */
  private noteTokenLocale(tokens: SessionTokens): void {
    if (isInterfaceLanguage(tokens.locale)) {
      this.accountLocale = tokens.locale;
      this.localeUnset = false;
    } else if (tokens.locale === null) this.localeUnset = true;
  }

  /** Exchanges the browser sign-in's code for tokens, which are not yet stored. */
  async exchangeGrant(grant: OAuthGrant): Promise<Session> {
    const tokens = await this.request<SessionTokens>(
      "/auth/oauth/desktop/exchange",
      grant,
    );
    this.noteTokenLocale(tokens);
    return tokens;
  }

  /** The stored session if this instance's API issued it; one issued elsewhere is set aside unused. */
  private async readSession(): Promise<SavedSession | null> {
    const saved = await this.store.read();
    if (!saved || saved.apiOrigin === this.api.origin) return saved;
    await this.store.setAside();
    log.warn(
      "auth",
      "Stored session was issued by another API origin; set aside, sign in again",
    );
    return null;
  }

  /** Forgets the session locally, then ends it on the instance. */
  async signOut(): Promise<void> {
    const token =
      this.tokens?.refreshToken ?? (await this.readSession())?.refreshToken;
    await this.forget();
    if (token) await this.revoke(token);
  }

  async setAccountLanguage(language: InterfaceLanguage): Promise<void> {
    const profile = await this.request<{ locale?: unknown }>(
      "/auth/me",
      { locale: language },
      undefined,
      { method: "PATCH" },
    );
    this.accountLocale = isInterfaceLanguage(profile.locale)
      ? profile.locale
      : language;
    this.localeUnset = false;
    await this.persistCurrent();
  }

  /**
   * The account's language from `GET /auth/me/profile`. An account that never chose one gets the
   * system's detected language recorded once; the engine answers the language the account speaks
   * either way. A failure here keeps what was known: the launcher must open in the language it
   * had rather than not open.
   */
  private async loadLocale(): Promise<void> {
    try {
      if (this.localeUnset) {
        const detected = resolveInterfaceLanguage({
          system: this.systemLanguages(),
        });
        const answer = await this.request<{ locale?: unknown }>(
          "/auth/me/detected-locale",
          { locale: detected },
          undefined,
          { method: "PUT" },
        );
        if (isInterfaceLanguage(answer.locale))
          this.accountLocale = answer.locale;
        this.localeUnset = false;
        return;
      }
      const profile = await this.request<{ locale?: unknown }>(
        "/auth/me/profile",
      );
      if (isInterfaceLanguage(profile.locale))
        this.accountLocale = profile.locale;
    } catch (error) {
      log.warn("auth", "Could not read the account language", { error });
    }
  }

  async me(): Promise<void> {
    let me: { sub: string; email: string; role: string };
    try {
      me = await this.request("/auth/me");
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 401 || !this.tokens)
        throw error;
      await this.refresh(this.tokens.refreshToken);
      me = await this.request("/auth/me");
    }
    this.state.user = {
      id: me.sub,
      email: me.email,
      role: me.role,
    } satisfies AuthUser;
  }

  async loadTenants(): Promise<void> {
    this.state.tenants = await fetchTenants(this.request, this.pageSize);
    // Persist known membership loss before any later outage can use the cache.
    await this.persistCurrent();
  }

  async loadFleet(tenantId: string): Promise<void> {
    if (!this.state.tenants.some((tenant) => tenant.id === tenantId))
      throw new ApiError(403);
    this.clearFleet();
    const { servers, total } = await fetchFleet(
      this.request,
      tenantId,
      this.pageSize,
    );
    this.state.servers = servers;
    if (this.state.selectedTenantId !== tenantId)
      log.info("auth", "Workspace selected", {
        from: this.state.selectedTenantId,
        to: tenantId,
      });
    this.state.selectedTenantId = tenantId;
    this.state.totalServers = total;
    await this.persistCurrent();
  }

  async loadState(preferred = this.state.selectedTenantId): Promise<void> {
    await this.me();
    await this.loadLocale();
    await this.loadTenants();
    const selected =
      this.state.tenants.find((tenant) => tenant.id === preferred) ??
      this.state.tenants.at(0);
    if (selected) await this.loadFleet(selected.id);
    else this.clearFleet();
    this.state.connection = "connected";
  }

  /** Reads the stored session once; an unreachable instance falls back to the stored authority. */
  async restore(): Promise<void> {
    if (this.restored) return;
    const saved = await this.readSession();
    if (!saved) {
      this.restored = true;
      return;
    }
    this.state.selectedTenantId = saved.tenantId;
    this.accountLocale = isInterfaceLanguage(saved.locale)
      ? saved.locale
      : null;
    if (saved.authority) {
      this.state.user = saved.authority.user;
      this.state.tenants = saved.authority.tenants;
    }
    try {
      await this.refresh(saved.refreshToken);
      log.info("auth", "Saved session restored");
    } catch (error) {
      log.warn("auth", "Could not refresh the saved session", {
        offlineFallback: error instanceof TransportError && !!saved.authority,
        error,
      });
      if (!(error instanceof TransportError) || !saved.authority) {
        this.state.user = null;
        this.state.tenants = [];
        throw error;
      }
      this.api.tokens = { accessToken: "", refreshToken: saved.refreshToken };
      this.state.user = saved.authority.user;
      this.state.tenants = saved.authority.tenants;
      this.state.connection = "unavailable";
    }
    this.restored = true;
  }
}
