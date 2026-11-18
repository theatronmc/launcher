import type {
  BedrockPlanStatus,
  BedrockRuntimeStatus,
} from "launcher/shared/core/bedrock.ts";
import type { AuthUser, TenantSummary } from "launcher/shared/core/auth.ts";
import type { InterfaceLanguage } from "launcher/shared/core/interface-language.ts";
import type { ServerLinkState } from "launcher/shared/core/server-links.ts";
import type { ServerSummary } from "launcher/shared/core/servers.ts";
import type {
  CreateLocalServer,
  LocalDirectoryView,
  LocalNotice,
  LocalOptions,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";

export type LauncherServer = Pick<
  ServerSummary,
  "id" | "name" | "active" | "minecraftVersion" | "bedrockSupport" | "updatedAt"
> & {
  link:
    | (Pick<
        ServerLinkState,
        | "status"
        | "onlinePlayers"
        | "pluginVersion"
        | "minecraftVersion"
        | "tps"
        | "lastSeenAt"
      > & {
        bedrock?: BedrockPlanStatus;
        /** What the `bedrock` module reports while it runs. */
        bedrockRuntime: BedrockRuntimeStatus | null;
      })
    | null;
};

/**
 * How a saved instance stands now: `offline` keeps its last checked document and session,
 * `blocked` means its address serves a different instance, `problem` any other refusal. Neither of
 * the last two is ever sent a credential.
 */
export type InstanceProfileStatus = "ready" | "offline" | "blocked" | "problem";

/** A saved Theatron instance as the renderer sees it. */
export interface InstanceProfileView {
  id: string;
  /** The panel origin's host. */
  label: string;
  panelOrigin: string;
  apiOrigin: string;
  instanceId: string;
  status: InstanceProfileStatus;
  /** Why the profile is not `ready`, worded; null when it is. */
  message: string | null;
  onlineSharing: boolean;
}

/** What an entered address leads to, shown before anything is saved or signed in to. */
export interface InstanceSummary {
  panelOrigin: string;
  apiOrigin: string;
  instanceId: string;
  pluginTargets: number;
  onlineSharing: boolean;
}

export interface LauncherState {
  /**
   * The language the launcher speaks right now: the signed-in account's, else the operating
   * system's. Resolved once, in main; the renderer follows it.
   */
  language: InterfaceLanguage;
  user: AuthUser | null;
  tenants: TenantSummary[];
  selectedTenantId: string | null;
  servers: LauncherServer[];
  totalServers: number;
  localServers: LocalServerView[];
  /** Local servers that belong to other saved instances, listed under those. */
  localElsewhere: number;
  /** Set once, when servers from an earlier launcher were bound to a saved instance. */
  localNotice: LocalNotice | null;
  localRecoveryWarning?: string | null;
  localOptions: LocalOptions | null;
  localConsole: {
    runtimeId: string;
    lines: string[];
    running: boolean;
    paperReady: boolean;
  } | null;
  connection: "connected" | "unavailable";
  profiles: InstanceProfileView[];
  /** The one instance the launcher works with; null until one is connected. */
  activeProfileId: string | null;
  /** The address this build offers on first run, if it has one. */
  defaultInstance: string | null;
  /** Set when the saved instances could not be read and were moved aside. */
  profilesWarning: string | null;
}

export type LauncherCommand =
  | { kind: "state" }
  | { kind: "localState" }
  | { kind: "localOptions" }
  | { kind: "consoleState"; runtimeId: string }
  | { kind: "localSettings"; runtimeId: string }
  | {
      kind: "updateLocalSettings";
      runtimeId: string;
      settings: LocalServerSettings;
    }
  | {
      kind: "listLocalDirectory" | "openLocalFile" | "revealLocalPath";
      runtimeId: string;
      path: string;
    }
  | { kind: "sendCommand"; runtimeId: string; input: string }
  | { kind: "setOnlineSharing"; runtimeId: string; enabled: boolean }
  /** Bedrock Support is the engine's server setting, the same one the web panel edits. */
  | { kind: "setBedrockSupport"; serverId: string; enabled: boolean }
  | { kind: "createLocal"; input: CreateLocalServer }
  | { kind: "resumeLocal"; runtimeId: string }
  | { kind: "stopLocal" | "restartLocal"; runtimeId: string }
  | { kind: "dismissLocalNotice" }
  | { kind: "loginBrowser" }
  /** Checks an address and describes the instance; nothing is saved. */
  | { kind: "discoverInstance"; address: string }
  /** Checks the address again, saves the instance and makes it the active one. */
  | { kind: "addProfile"; address: string }
  | { kind: "selectProfile" | "removeProfile"; profileId: string }
  /** The language picker: `PATCH /auth/me { locale }`, so the web panel and its emails follow. */
  | { kind: "setLanguage"; language: InterfaceLanguage }
  | { kind: "logout" }
  | { kind: "cancelOAuth" }
  | { kind: "openServer"; serverId: string }
  | {
      kind: "openWebsite";
      page: "servers" | "account" | "eula";
    };

export type LauncherResult =
  | {
      ok: true;
      state: LauncherState;
      directory?: LocalDirectoryView;
      settings?: LocalServerSettings;
      instance?: InstanceSummary;
    }
  | {
      ok: false;
      message: string;
      state: LauncherState;
    };

export interface LauncherBridge {
  invoke(command: LauncherCommand): Promise<LauncherResult>;
  /**
   * The operating system's preferred languages, most preferred first (BCP 47): what the launcher
   * speaks before anyone signs in. Read once at load, so the first paint is already in the right
   * language.
   */
  readonly systemLanguages: readonly string[];
}

export const IPC_CHANNEL = "launcher:invoke";
export const SYSTEM_LANGUAGES_CHANNEL = "launcher:system-languages";
