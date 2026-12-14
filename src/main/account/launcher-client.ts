import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { PublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import type { ServerLinkRow } from "launcher/shared/core/server-links.ts";
import type { InterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import type {
  LauncherCommand,
  LauncherResult,
  LauncherState,
} from "launcher/shared/ipc.ts";
import type {
  LocalDirectoryView,
  LocalServerSettings,
} from "launcher/shared/local-servers.ts";
import { canReuse } from "launcher/shared/reusable-server.ts";
import { isTenantAdmin } from "launcher/shared/tenant-role.ts";
import { serverUrl } from "launcher/main/instance/origins.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { setMainLanguage, t } from "launcher/main/platform/language.ts";
import { log } from "launcher/main/platform/logger.ts";
import { SharingRefused } from "launcher/shared/sharing-refused.ts";
import { AccountSession } from "launcher/main/account/account-session.ts";
import {
  ApiError,
  errorMessage,
  TransportError,
} from "launcher/main/account/api-errors.ts";
import {
  controlLocally,
  isLocalControl,
  listedConsole,
} from "launcher/main/account/local-control.ts";
import type { LocalServersPort } from "launcher/main/account/local-servers-port.ts";
import {
  OAuthCancelled,
  type NativeOAuth,
} from "launcher/main/account/native-oauth.ts";
import type { SessionStore } from "launcher/main/account/session-store.ts";
import { configuredOrigin } from "launcher/main/instance/origins.ts";

/** How the client learns the operating system's languages and tells the app the language moved. */
export interface LanguageHooks {
  /** The OS's preferred languages, most preferred first. */
  system?: () => readonly string[];
  /** The resolved language changed (sign-in, sign-out, the picker): menus and tray rebuild. */
  changed?: (language: InterfaceLanguage) => void;
}

export interface LauncherClientOptions {
  /** The one instance this client talks to: its API, and its panel for the browser. */
  config: { apiOrigin: string; panelOrigin: string };
  store: SessionStore;
  /** Turns whatever crossed the IPC boundary into a command, or throws. */
  parseCommand: (input: unknown) => LauncherCommand;
  openExternal: (url: string) => Promise<unknown>;
  pageSize?: number;
  oauth?: Pick<NativeOAuth, "authorizeInBrowser" | "cancel">;
  languageHooks?: LanguageHooks;
}

const LOCAL_COMMANDS = new Set<LauncherCommand["kind"]>([
  "localState",
  "dismissLocalNotice",
  "consoleState",
  "localSettings",
  "updateLocalSettings",
  "listLocalDirectory",
  "openLocalFile",
  "revealLocalPath",
  "sendCommand",
  "setOnlineSharing",
  "resumeLocal",
  "stopLocal",
  "restartLocal",
]);

/** Commands the renderer repeats on its own timers: logged per kind only when the outcome changes. */
const TIMER_POLLED = new Set<LauncherCommand["kind"]>([
  "state",
  "localState",
  "consoleState",
]);

interface CommandOutput {
  directory?: LocalDirectoryView;
  settings?: LocalServerSettings;
}

/**
 * One account authority in main, for one instance. Serialized operations make refresh rotation and
 * logout race-free. Switching instance closes it and builds another.
 */
export class LauncherClient {
  private readonly session: AccountSession;
  private readonly panelOrigin: string;
  private readonly parseCommand: LauncherClientOptions["parseCommand"];
  private readonly openExternal: LauncherClientOptions["openExternal"];
  private readonly oauth: LauncherClientOptions["oauth"];
  private readonly languageHooks: LanguageHooks;
  private queue: Promise<unknown> = Promise.resolve();
  private localQueue: Promise<unknown> = Promise.resolve();
  private pending = 0;
  private localPending = 0;
  private authChanging = 0;
  private sessionEpoch = 0;
  private authEpoch = 0;
  private local: LocalServersPort | null = null;
  private closed = false;

  constructor(options: LauncherClientOptions) {
    this.parseCommand = options.parseCommand;
    this.openExternal = options.openExternal;
    this.oauth = options.oauth;
    this.languageHooks = options.languageHooks ?? {};
    this.panelOrigin = configuredOrigin(options.config.panelOrigin);
    this.session = new AccountSession({
      apiOrigin: options.config.apiOrigin,
      store: options.store,
      pageSize: options.pageSize ?? 100,
      systemLanguages: this.languageHooks.system,
      onForget: () => {
        this.local?.accountChanged(false);
        this.sessionEpoch++;
      },
    });
  }

  private get state(): LauncherState {
    return this.session.state;
  }

  private get tokens() {
    return this.session.tokens;
  }

  language(): InterfaceLanguage {
    return this.session.language();
  }

  /** Points the main process's own wording at the current language, telling the app on a change. */
  private syncLanguage(): InterfaceLanguage {
    const language = this.language();
    if (setMainLanguage(language)) this.languageHooks.changed?.(language);
    return language;
  }

  attachLocalServers(local: LocalServersPort) {
    this.local = local;
  }

  /**
   * Leaves this instance: a pending browser sign-in and every request in flight are cancelled and
   * the tokens held in memory dropped. The stored session stays. Resolves once nothing queued can
   * still reach the instance.
   */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.authEpoch++;
    this.sessionEpoch++;
    this.oauth?.cancel();
    this.session.close();
    await Promise.all([this.queue, this.localQueue]);
  }

  /** What the renderer would see now, without asking the instance anything. */
  currentState(): LauncherState {
    return this.snapshot();
  }

  private snapshot(): LauncherState {
    const admins = this.state.user
      ? this.state.tenants.filter(isTenantAdmin).map((tenant) => tenant.id)
      : null;
    const localServers = this.local?.views(admins) ?? [];
    return structuredClone({
      ...this.state,
      language: this.syncLanguage(),
      localConsole: listedConsole(this.state.localConsole, localServers),
      localServers,
      localElsewhere: this.local?.elsewhere() ?? 0,
      localNotice: this.local?.localNotice() ?? null,
      localRecoveryWarning: this.local?.recoveryWarning ?? null,
    });
  }

  private assertLocalAuthority(tenantId: string) {
    if (this.authChanging)
      throw new AuthoredError("Main.errors.accountChanging");
    if (!this.tokens || !this.state.user) throw new ApiError(401);
    if (
      !isTenantAdmin(
        this.state.tenants.find((tenant) => tenant.id === tenantId),
      )
    )
      throw new ApiError(403);
  }

  private assertLocalControl(runtimeId: string) {
    const local = this.requireLocal();
    if (
      local.bindingOf(runtimeId) === "earlier" ||
      !this.state.user ||
      local.inUse(runtimeId)
    )
      return;
    this.assertLocalAuthority(local.tenantOf(runtimeId));
  }

  private assertInstanceControl(runtimeId: string) {
    const local = this.requireLocal();
    if (local.bindingOf(runtimeId) !== "instance")
      throw new AuthoredError("Main.local.earlierServer");
    this.assertLocalAuthority(local.tenantOf(runtimeId));
  }

  private async authorizeRuntime(tenantId: string, allowOffline = false) {
    // Existing local runtimes use the last verified authority. The periodic cloud
    // state refresh updates/revokes it without putting console/Stop behind network I/O.
    if (allowOffline) {
      this.assertLocalAuthority(tenantId);
      return;
    }
    if (!this.tokens || !this.state.user) throw new ApiError(401);
    await this.session.me();
    await this.session.loadTenants();
    this.state.connection = "connected";
    this.assertLocalAuthority(tenantId);
  }

  private async handleFailure(error: unknown) {
    if (error instanceof ApiError && error.status === 401) {
      log.info("auth", "Session rejected by Theatron (401); signing out");
      await this.session.forget();
    } else if (error instanceof ApiError && [403, 404].includes(error.status)) {
      this.state.tenants = [];
      this.state.localConsole = null;
      this.session.clearFleet();
      await this.session.persistCurrent();
    } else if (error instanceof TransportError)
      this.state.connection = "unavailable";
  }

  /** Runs `work` after every cloud operation already queued, so refresh rotation never races. */
  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private runtimeRequest<T>(
    tenantId: string,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.enqueue(async () => {
      try {
        await this.authorizeRuntime(tenantId);
        return await work();
      } catch (error) {
        await this.handleFailure(error);
        throw AuthoredError.worded(errorMessage(error));
      }
    });
  }

  runtimeCloud(): RuntimeCloud {
    const request = this.session.request;
    return {
      authorize: (tenantId, allowOffline) =>
        allowOffline
          ? this.authorizeRuntime(tenantId, true)
          : this.runtimeRequest(tenantId, () => Promise.resolve()),
      admit: (tenantId, body) =>
        this.runtimeRequest(tenantId, () =>
          request("/api/tenants/servers", body, tenantId),
        ),
      enrollment: (tenantId, serverId) =>
        this.runtimeRequest(tenantId, () =>
          request(
            `/api/tenants/servers/${serverId}/installation-enrollment-token`,
            {},
            tenantId,
          ),
        ),
      extensions: (tenantId, serverId) =>
        this.runtimeRequest(tenantId, () =>
          request(
            `/api/tenants/servers/${serverId}/extensions/installation`,
            undefined,
            tenantId,
          ),
        ),
      link: (tenantId, serverId) =>
        this.runtimeRequest(tenantId, async () => {
          const links = await request<{ data: ServerLinkRow[] }>(
            "/api/tenants/server-links",
            undefined,
            tenantId,
          );
          return links.data.find((link) => link.serverId === serverId) ?? null;
        }),
      // Sharing tells the engine refusing (stop and say why) from being unreachable (retry), so
      // this skips `runtimeRequest`, which folds both into one message.
      publicAddressToken: (tenantId, serverId) =>
        this.enqueue(async () => {
          try {
            this.assertLocalAuthority(tenantId);
            return await request<PublicAddressTokenResponse>(
              `/api/tenants/servers/${serverId}/public-address-token`,
              {},
              tenantId,
            );
          } catch (error) {
            if (error instanceof ApiError && error.status === 401) {
              if (this.tokens) await this.handleFailure(error);
              throw new SharingRefused("signed_out");
            }
            if (error instanceof ApiError && [403, 404].includes(error.status))
              throw new SharingRefused("not_allowed");
            throw error;
          }
        }),
    };
  }

  invoke(input: unknown): Promise<LauncherResult> {
    let command: LauncherCommand;
    try {
      command = this.parseCommand(input);
    } catch (error) {
      this.syncLanguage();
      log.warn("ipc", "Rejected malformed command", { error });
      return Promise.resolve({
        ok: false,
        message: t("Main.errors.invalidRequest"),
        state: this.snapshot(),
      });
    }
    return this.run(command);
  }

  run(command: LauncherCommand): Promise<LauncherResult> {
    if (command.kind === "cancelOAuth") {
      log.info("auth", "Sign-in cancelled by the user");
      this.authEpoch++;
      this.oauth?.cancel();
      return Promise.resolve({ ok: true, state: this.snapshot() });
    }
    const local = LOCAL_COMMANDS.has(command.kind);
    const pending = local ? this.localPending : this.pending;
    this.syncLanguage();
    if (pending >= 8)
      return Promise.resolve({
        ok: false,
        message: t("Main.errors.busy"),
        state: this.snapshot(),
      });
    const changesAccount = ["loginBrowser", "logout"].includes(command.kind);
    if (changesAccount) {
      this.authChanging++;
      this.sessionEpoch++;
    }
    if (local) this.localPending++;
    else this.pending++;
    const epoch = this.sessionEpoch;
    const run = (local ? this.localQueue : this.queue).then(
      async (): Promise<LauncherResult> => {
        this.syncLanguage();
        if (this.closed)
          return {
            ok: false,
            message: t("Main.errors.accountChanging"),
            state: this.snapshot(),
          };
        const polled = TIMER_POLLED.has(command.kind);
        const runtimeId =
          "runtimeId" in command ? command.runtimeId : undefined;
        const started = Date.now();
        try {
          // Signed out, or for a server in use, local control rests on the journal alone, so a
          // sign-in in progress does not hold up a Stop.
          const accountBound = () =>
            !isLocalControl(command) ||
            (this.state.user !== null && !this.serverInUse(runtimeId));
          const changed = () =>
            this.authChanging > 0 || epoch !== this.sessionEpoch;
          if (local && accountBound() && changed())
            throw new AuthoredError("Main.errors.accountChanging");
          const extra = await this.execute(command);
          if (local) {
            if (accountBound() && changed())
              throw new AuthoredError("Main.errors.accountChanged");
            if (runtimeId !== undefined && accountBound()) {
              if (isLocalControl(command)) this.assertLocalControl(runtimeId);
              else this.assertInstanceControl(runtimeId);
            }
          }
          if (polled)
            log.recovered(`command:${command.kind}`, () => {
              log.info("command", `${command.kind} succeeds again`);
            });
          else
            log.info("command", `${command.kind} done`, {
              runtime: runtimeId,
              ms: Date.now() - started,
            });
          return {
            ok: true,
            state: this.snapshot(),
            ...extra,
          };
        } catch (error) {
          const failed = () => {
            log.warn("command", `${command.kind} failed`, {
              runtime: runtimeId,
              ms: Date.now() - started,
              error,
            });
          };
          if (polled)
            log.onChange(
              `command:${command.kind}`,
              errorMessage(error),
              failed,
            );
          else failed();
          // Local denial is based on an already verified snapshot, not a new cloud
          // revocation. Only the cloud queue may rotate/persist/forget credentials.
          if (!local) await this.handleFailure(error);
          return {
            ok: false,
            message: errorMessage(error),
            state: this.snapshot(),
          };
        } finally {
          if (changesAccount) this.authChanging--;
          if (local) this.localPending--;
          else this.pending--;
        }
      },
    );
    if (local) this.localQueue = run.catch(() => undefined);
    else this.queue = run.catch(() => undefined);
    return run;
  }

  private serverInUse(runtimeId: string | undefined): boolean {
    return runtimeId !== undefined && !!this.local?.inUse(runtimeId);
  }

  private requireLocal(): LocalServersPort {
    if (!this.local) throw new ApiError(404);
    return this.local;
  }

  private async execute(
    command: LauncherCommand,
  ): Promise<CommandOutput | undefined> {
    if (isLocalControl(command)) {
      if ("runtimeId" in command) {
        const consoleCommand =
          command.kind === "consoleState" || command.kind === "sendCommand";
        if (consoleCommand) this.state.localConsole = null;
        this.assertLocalControl(command.runtimeId);
      }
      const { console, ...output } = await controlLocally(
        this.requireLocal(),
        command,
      );
      if (console) this.state.localConsole = console;
      return output;
    }
    switch (command.kind) {
      case "localOptions":
      case "createLocal":
        return this.executeLocalCatalog(command);
      case "setBedrockSupport":
        return this.setBedrockSupport(command);
      case "setOnlineSharing": {
        const local = this.requireLocal();
        this.assertInstanceControl(command.runtimeId);
        await local.setOnlineSharing(command.runtimeId, command.enabled);
        return;
      }
      case "resumeLocal": {
        const local = this.requireLocal();
        this.assertInstanceControl(command.runtimeId);
        local.resume(command.runtimeId);
        return;
      }
      case "cancelOAuth":
        return;
      case "loginBrowser":
        return this.signInWithBrowser();
      case "logout":
        await this.session.signOut();
        return;
      case "openWebsite":
        return this.openWebsite(command.page);
      case "state":
      case "setLanguage":
      case "openServer":
        return this.executeAuthenticated(command);
    }
  }

  private async executeLocalCatalog(
    command: Extract<LauncherCommand, { kind: "localOptions" | "createLocal" }>,
  ): Promise<undefined> {
    const tenantId = this.state.selectedTenantId;
    if (!this.local || !tenantId) throw new ApiError(403);
    await this.authorizeRuntime(tenantId);
    const catalog = await this.session.request<PluginReleaseDownload[]>(
      "/api/tenants/plugin-releases",
      undefined,
      tenantId,
    );
    const options = this.local.options(catalog);
    this.state.localOptions = options;
    if (command.kind === "createLocal") {
      const target = catalog.find(
        (candidate) => candidate.targetId === command.input.targetId,
      );
      if (!target) throw new ApiError(404);
      if (command.input.serverId) {
        await this.session.loadFleet(tenantId);
        const server = this.state.servers.find(
          (row) => row.id === command.input.serverId,
        );
        if (!server || !canReuse(server) || server.name !== command.input.name)
          throw new AuthoredError("Main.errors.serverUnavailable");
      }
      await this.local.create(tenantId, command.input, target);
    }
  }

  private async setBedrockSupport(
    command: Extract<LauncherCommand, { kind: "setBedrockSupport" }>,
  ): Promise<undefined> {
    const tenantId = this.state.selectedTenantId;
    const server = this.state.servers.find(
      (candidate) => candidate.id === command.serverId,
    );
    if (!tenantId || !server) throw new ApiError(404);
    try {
      await this.authorizeRuntime(tenantId);
    } catch (error) {
      // A member is refused here, not by the engine: that 403 must not read as lost access.
      if (
        error instanceof ApiError &&
        error.status === 403 &&
        this.state.tenants.some((tenant) => tenant.id === tenantId)
      )
        throw new AuthoredError("Main.errors.roleCannotChange");
      throw error;
    }
    try {
      await this.session.request(
        `/api/tenants/servers/${server.id}`,
        {
          bedrockSupport: command.enabled,
          expectedUpdatedAt: server.updatedAt,
        },
        tenantId,
        { method: "PATCH" },
      );
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) throw error;
      // Saved from the Web Panel meanwhile: show its value, never overwrite it blindly.
      await this.session.loadFleet(tenantId);
      throw new AuthoredError("Main.errors.bedrockChangedOnWeb");
    }
    await this.session.loadFleet(tenantId);
  }

  /**
   * The only way in: the web sign-in page in the system browser, with its own password check or a
   * provider button. Only a PKCE-bound code returns here.
   */
  private async signInWithBrowser(): Promise<undefined> {
    const epoch = ++this.authEpoch;
    const oauth = this.oauth;
    if (!oauth) throw new ApiError(404);
    await this.session.forget();
    if (epoch !== this.authEpoch)
      throw new OAuthCancelled("Main.oauth.cancelled");
    const grant = await oauth.authorizeInBrowser(this.panelOrigin);
    if (epoch !== this.authEpoch)
      throw new OAuthCancelled("Main.oauth.cancelled");
    const tokens = await this.session.exchangeGrant(grant);
    if (epoch !== this.authEpoch) {
      await this.session.revoke(tokens.refreshToken);
      throw new OAuthCancelled("Main.oauth.cancelled");
    }
    try {
      await this.session.persist(tokens);
      await this.session.loadState();
      this.local?.accountChanged(true);
    } finally {
      if (epoch !== this.authEpoch) {
        const token = this.tokens?.refreshToken ?? tokens.refreshToken;
        await this.session.forget();
        await this.session.revoke(token).catch(() => undefined);
      }
    }
    if (epoch !== this.authEpoch)
      throw new OAuthCancelled("Main.oauth.cancelled");
  }

  private async openWebsite(
    page: Extract<LauncherCommand, { kind: "openWebsite" }>["page"],
  ): Promise<undefined> {
    if (page === "eula") {
      await this.openExternal("https://www.minecraft.net/en-us/eula");
      return;
    }
    if (!this.state.user) throw new ApiError(401);
    await this.openExternal(
      `${this.panelOrigin}${page === "servers" ? "/workspace/servers" : "/workspace/account"}`,
    );
  }

  /** Commands that need the stored session restored first; signed out, only `state` succeeds. */
  private async executeAuthenticated(
    command: Extract<
      LauncherCommand,
      { kind: "state" | "setLanguage" | "openServer" }
    >,
  ): Promise<undefined> {
    await this.session.restore();
    if (!this.tokens) {
      if (command.kind !== "state") throw new ApiError(401);
      return;
    }
    if (command.kind === "setLanguage") {
      if (!this.state.user) throw new ApiError(401);
      await this.session.setAccountLanguage(command.language);
      return;
    }
    if (command.kind === "openServer") {
      const owned = this.local
        ?.views(this.state.tenants.map((tenant) => tenant.id))
        .find(
          (runtime) =>
            !runtime.earlier && runtime.serverId === command.serverId,
        );
      if (owned && this.local) {
        await this.authorizeRuntime(this.local.tenantOf(owned.id), true);
        await this.openExternal(serverUrl(this.panelOrigin, command.serverId));
        return;
      }
      const tenantId = this.state.selectedTenantId;
      if (!tenantId) throw new ApiError(403);
      await this.session.loadState(tenantId);
      if (
        this.state.selectedTenantId !== tenantId ||
        !this.state.servers.some((server) => server.id === command.serverId)
      )
        throw new ApiError(404);
      await this.openExternal(serverUrl(this.panelOrigin, command.serverId));
      return;
    }
    try {
      await this.session.loadState();
    } catch (error) {
      if (!(error instanceof TransportError) || !this.session.isSignedIn())
        throw error;
      this.state.connection = "unavailable";
    }
  }
}
