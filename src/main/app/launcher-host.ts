import { resolveInterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import type {
  InstanceSummary,
  LauncherCommand,
  LauncherResult,
  LauncherState,
} from "launcher/shared/ipc.ts";
import { SharingRefused } from "launcher/shared/sharing-refused.ts";
import {
  activeInstance,
  type ActiveInstance,
} from "launcher/main/instance/active-instance.ts";
import type { DiscoveredInstance } from "launcher/main/instance/discover-instance.ts";
import { discoveryProblemMessage } from "launcher/main/instance/discovery-problem.ts";
import type { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import type { InstanceProfile } from "launcher/main/instance/profile-store.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { setMainLanguage, t } from "launcher/main/platform/language.ts";
import { log } from "launcher/main/platform/logger.ts";
import { emptyState } from "launcher/main/account/account-session.ts";
import { errorMessage } from "launcher/main/account/api-errors.ts";
import {
  controlLocally,
  isLocalControl,
  listedConsole,
  type LocalControlCommand,
} from "launcher/main/account/local-control.ts";
import type {
  LanguageHooks,
  LauncherClient,
} from "launcher/main/account/launcher-client.ts";
import type { LocalServersPort } from "launcher/main/account/local-servers-port.ts";

const OFFLINE_RECHECK_MS = 30_000;

const PROFILE_COMMANDS = [
  "discoverInstance",
  "addProfile",
  "selectProfile",
  "removeProfile",
] as const;

/** What answers without an instance: the screens that let a person connect one. */
const WITHOUT_INSTANCE = new Set<LauncherCommand["kind"]>([
  "state",
  "localState",
  "cancelOAuth",
]);

type ProfileCommand = Extract<
  LauncherCommand,
  { kind: (typeof PROFILE_COMMANDS)[number] }
>;

function isProfileCommand(command: LauncherCommand): command is ProfileCommand {
  return (PROFILE_COMMANDS as readonly string[]).includes(command.kind);
}

export interface LauncherHostOptions {
  profiles: InstanceProfiles;
  /** Builds the account client of one profile, bound to that profile's origins and session. */
  createClient: (profile: InstanceProfile) => LauncherClient;
  /** Ends a removed profile's stored session at its own API origin, best effort. */
  endSession: (profile: InstanceProfile) => Promise<void>;
  parseCommand: (input: unknown) => LauncherCommand;
  /** The address this build offers on first run. */
  defaultInstance: string | null;
  languageHooks?: LanguageHooks;
  now?: () => number;
}

function summary(instance: DiscoveredInstance): InstanceSummary {
  return {
    panelOrigin: instance.panelOrigin,
    apiOrigin: instance.apiOrigin,
    instanceId: instance.instanceId,
    pluginTargets: instance.plugin.targets.length,
    onlineSharing: instance.capabilities.onlineSharing !== null,
  };
}

/**
 * The launcher's one active instance and its account client. Every command reaches the client of
 * the active profile only; switching closes that client (its sign-in, its requests, its tokens)
 * before the next profile's is built, so nothing of one instance is ever sent to another.
 */
export class LauncherHost {
  private client: LauncherClient | null = null;
  private connected: ActiveInstance | null = null;
  private local: LocalServersPort | null = null;
  /** The console shown while no client answers for the active profile. */
  private localConsole: LauncherState["localConsole"] = null;
  private queue: Promise<unknown> = Promise.resolve();
  private ready: Promise<void> = Promise.resolve();
  private switching = 0;
  private unavailable = false;
  private readonly profiles: InstanceProfiles;
  private readonly createClient: LauncherHostOptions["createClient"];
  private readonly endSession: LauncherHostOptions["endSession"];
  private readonly parseCommand: LauncherHostOptions["parseCommand"];
  private readonly defaultInstance: string | null;
  private readonly languageHooks: LanguageHooks;
  private readonly now: () => number;

  constructor(options: LauncherHostOptions) {
    this.profiles = options.profiles;
    this.createClient = options.createClient;
    this.endSession = options.endSession;
    this.parseCommand = options.parseCommand;
    this.defaultInstance = options.defaultInstance;
    this.languageHooks = options.languageHooks ?? {};
    this.now = options.now ?? Date.now;
  }

  /** Loads the saved profiles and checks the active one before anything is sent to it. */
  initialize(): Promise<void> {
    this.ready = this.enqueue(async () => {
      try {
        await this.profiles.load();
      } catch (error) {
        this.unavailable = true;
        log.error("instance", "Saved instances could not be loaded", {
          error,
        });
        return;
      }
      await this.recheckActive().catch((error: unknown) => {
        log.error("instance", "Could not open the active instance", {
          error,
        });
      });
    });
    return this.ready;
  }

  private async syncLocal(
    activeProfileId = this.profiles.active?.id ?? null,
  ): Promise<void> {
    await this.local?.bindInstances(
      this.profiles.list().map(activeInstance),
      activeProfileId,
    );
  }

  language() {
    return (
      this.client?.language() ??
      resolveInterfaceLanguage({ system: this.languageHooks.system?.() ?? [] })
    );
  }

  /** The instance local servers and the account client use right now. */
  activeInstance(): ActiveInstance | null {
    return this.connected;
  }

  attachLocalServers(local: LocalServersPort): Promise<void> {
    this.local = local;
    this.client?.attachLocalServers(local);
    return this.enqueue(() => this.syncLocal());
  }

  /** Ends a pending browser sign-in, as the app quits. */
  cancelSignIn(): void {
    void this.client?.run({ kind: "cancelOAuth" });
  }

  /** Local servers reach the instance through whichever client is active when they ask. */
  runtimeCloud(): RuntimeCloud {
    const current = async (): Promise<RuntimeCloud> => {
      await this.ready;
      if (!this.client || this.switching)
        throw new AuthoredError("Main.errors.noInstance");
      return this.client.runtimeCloud();
    };
    const forward = <
      K extends Exclude<keyof RuntimeCloud, "publicAddressToken">,
    >(
      key: K,
    ) =>
      (async (...args: Parameters<RuntimeCloud[K]>) => {
        const cloud = await current();
        return Reflect.apply(cloud[key], cloud, args) as ReturnType<
          RuntimeCloud[K]
        >;
      }) as RuntimeCloud[K];
    return {
      authorize: forward("authorize"),
      admit: forward("admit"),
      enrollment: forward("enrollment"),
      link: forward("link"),
      extensions: forward("extensions"),
      publicAddressToken: async (tenantId, serverId) => {
        const cloud = await current().catch(() => {
          throw new SharingRefused("signed_out");
        });
        return cloud.publicAddressToken(tenantId, serverId);
      },
    };
  }

  async invoke(input: unknown): Promise<LauncherResult> {
    await this.ready;
    let command: LauncherCommand | null;
    try {
      command = this.parseCommand(input);
    } catch {
      command = null;
    }
    if (!command) {
      log.warn("ipc", "Rejected malformed command");
      return this.failure(t("Main.errors.invalidRequest"));
    }
    if (isProfileCommand(command))
      return this.enqueue(() => this.profileCommand(command));
    if (command.kind === "state") await this.recheckIfOffline();
    const client = this.client;
    if (!client || this.switching) return this.withoutClient(command);
    const result = await client.run(command);
    if (client !== this.client)
      return this.failure(t("Main.errors.accountChanging"));
    return { ...result, state: this.decorate(result.state) };
  }

  private enqueue<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private decorate(state: LauncherState): LauncherState {
    return {
      ...state,
      profiles: this.profiles.views(),
      activeProfileId: this.profiles.active?.id ?? null,
      defaultInstance: this.defaultInstance,
      profilesWarning: this.profiles.recoveryWarning,
    };
  }

  /** Without a client, the active profile's local servers are still listed, for local control. */
  private state(): LauncherState {
    if (this.client && !this.switching)
      return this.decorate(this.client.currentState());
    const language = this.language();
    if (setMainLanguage(language)) this.languageHooks.changed?.(language);
    const local = this.switching ? null : this.local;
    const localServers = local?.views(null) ?? [];
    return this.decorate({
      ...emptyState(),
      language,
      localServers,
      localElsewhere: local?.elsewhere() ?? 0,
      localNotice: local?.localNotice() ?? null,
      localRecoveryWarning: local?.recoveryWarning ?? null,
      localConsole: listedConsole(this.localConsole, localServers),
    });
  }

  private failure(message: string): LauncherResult {
    return { ok: false, message, state: this.state() };
  }

  private noInstanceMessage(): string {
    const active = this.profiles.active;
    return (
      (active && this.profiles.message(active.id)) ??
      t("Main.errors.noInstance")
    );
  }

  private async withoutClient(
    command: LauncherCommand,
  ): Promise<LauncherResult> {
    if (this.local && isLocalControl(command))
      return this.controlWithoutClient(this.local, command);
    if (WITHOUT_INSTANCE.has(command.kind))
      return { ok: true, state: this.state() };
    if (this.switching) return this.failure(t("Main.errors.accountChanging"));
    return this.failure(this.noInstanceMessage());
  }

  private async controlWithoutClient(
    local: LocalServersPort,
    command: LocalControlCommand,
  ): Promise<LauncherResult> {
    try {
      const { console, ...output } = await controlLocally(local, command);
      if (console) this.localConsole = console;
      return { ok: true, state: this.state(), ...output };
    } catch (error) {
      log.warn("command", `${command.kind} failed`, { error });
      return this.failure(errorMessage(error));
    }
  }

  private async profileCommand(
    command: ProfileCommand,
  ): Promise<LauncherResult> {
    if (this.unavailable && command.kind !== "discoverInstance")
      return this.failure(t("Main.errors.generic"));
    try {
      switch (command.kind) {
        case "discoverInstance": {
          const found = await this.profiles.discover(command.address);
          if (!found.ok)
            return this.failure(discoveryProblemMessage(found.problem));
          return {
            ok: true,
            state: this.state(),
            instance: summary(found.instance),
          };
        }
        case "addProfile": {
          const found = await this.profiles.discover(command.address);
          if (!found.ok)
            return this.failure(discoveryProblemMessage(found.problem));
          const saved = this.profiles
            .views()
            .find((view) => view.instanceId === found.instance.instanceId);
          this.assertCanLeave(saved?.id ?? null);
          const profile = await this.profiles.save(found.instance);
          return await this.activate(profile.id);
        }
        case "selectProfile": {
          if (!this.profiles.get(command.profileId))
            return this.failure(t("Main.errors.invalidRequest"));
          this.assertCanLeave(command.profileId);
          return await this.activate(command.profileId);
        }
        case "removeProfile": {
          const profile = this.profiles.get(command.profileId);
          if (!profile) return this.failure(t("Main.errors.invalidRequest"));
          await this.local?.forgetRemovedServers();
          const servers = this.local?.boundTo(profile) ?? [];
          if (servers.length > 0)
            throw new AuthoredError("Main.errors.serversOnInstance", {
              names: servers.join(", "),
            });
          if (profile.id === this.profiles.active?.id) {
            this.assertCanLeave(null);
            await this.moveTo(null, () => this.drop(profile));
          } else await this.drop(profile);
          await this.syncLocal();
          return { ok: true, state: this.state() };
        }
      }
    } catch (error) {
      log.warn("instance", `${command.kind} failed`, { error });
      return this.failure(errorMessage(error));
    }
  }

  private assertCanLeave(next: string | null): void {
    const active = this.profiles.active;
    if (active && active.id !== next && this.local?.busy())
      throw new AuthoredError("Main.errors.stopServersToSwitch");
  }

  private async drop(profile: InstanceProfile): Promise<void> {
    if (await this.stillServed(profile.id)) await this.endSession(profile);
    await this.profiles.remove(profile.id);
  }

  /**
   * Leaves the active profile, then binds the local servers to `next` and runs `change`. The bind
   * is where the busy check and the switch are one step: it refuses while a server is in use, and
   * once it has passed no server of the profile left can be started. The client is closed before
   * it, so nothing queued on it can slip a start in between. A failure reconnects the profile
   * left and surfaces its own error.
   */
  private async moveTo(
    next: string | null,
    change: () => Promise<void>,
  ): Promise<void> {
    this.local?.holdStarts(true);
    try {
      await this.leave();
      await this.syncLocal(next);
      await change();
    } catch (error) {
      await this.recheckActive().catch((recheckError: unknown) => {
        log.error("instance", "Could not reconnect the instance left", {
          error: recheckError,
        });
      });
      throw error;
    } finally {
      this.local?.holdStarts(false);
    }
  }

  private async activate(id: string): Promise<LauncherResult> {
    this.switching++;
    try {
      if (this.profiles.active?.id !== id)
        await this.moveTo(id, () => this.profiles.select(id));
      await this.recheckActive();
    } finally {
      this.switching--;
    }
    const client = this.client;
    if (!client) return this.failure(this.noInstanceMessage());
    const result = await client.run({ kind: "state" });
    return { ...result, state: this.decorate(result.state) };
  }

  private async leave(): Promise<void> {
    await this.disconnect();
    this.localConsole = null;
  }

  private async disconnect(): Promise<void> {
    const client = this.client;
    this.client = null;
    this.connected = null;
    if (!client) return;
    this.local?.accountChanged(false);
    await client.close();
  }

  private connect(profile: InstanceProfile): void {
    const instance = activeInstance(profile);
    const client = this.createClient(profile);
    if (this.local) client.attachLocalServers(this.local);
    this.client = client;
    this.connected = instance;
    log.info("instance", "Connected", {
      profile: profile.id,
      api: profile.apiOrigin,
      panel: profile.panelOrigin,
    });
  }

  private async recheckActive(): Promise<void> {
    try {
      await this.recheckProfile();
    } catch (error) {
      await this.syncLocal().catch((syncError: unknown) => {
        log.error(
          "instance",
          "Local servers not bound to the active instance",
          {
            error: syncError,
          },
        );
      });
      throw error;
    }
    await this.syncLocal();
  }

  private async recheckProfile(): Promise<void> {
    const active = this.profiles.active;
    if (!active) return;
    const status = await this.profiles.recheck(active.id);
    const profile = this.profiles.get(active.id);
    if (!profile || (status !== "ready" && status !== "offline")) {
      await this.leave();
      return;
    }
    const connected = this.connected;
    if (
      this.client &&
      connected?.apiOrigin === profile.apiOrigin &&
      connected.panelOrigin === profile.panelOrigin
    ) {
      this.connected = activeInstance(profile);
      return;
    }
    await this.disconnect();
    this.connect(profile);
  }

  private async stillServed(id: string): Promise<boolean> {
    const status = this.profiles.status(id);
    if (status === "blocked" || status === "offline") return false;
    return (await this.profiles.recheck(id).catch(() => null)) === "ready";
  }

  private async recheckIfOffline(): Promise<void> {
    const active = this.profiles.active;
    if (
      !active ||
      this.profiles.status(active.id) !== "offline" ||
      this.now() - this.profiles.checkedAt(active.id) < OFFLINE_RECHECK_MS
    )
      return;
    await this.enqueue(async () => {
      if (
        this.profiles.active?.id === active.id &&
        this.profiles.status(active.id) === "offline"
      )
        await this.recheckActive().catch((error: unknown) => {
          log.warn("instance", "Could not check the instance again", {
            error,
          });
        });
    });
  }
}
