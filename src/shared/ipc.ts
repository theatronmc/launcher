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
  localRecoveryWarning?: string | null;
  localOptions: LocalOptions | null;
  localConsole: {
    runtimeId: string;
    lines: string[];
    running: boolean;
    paperReady: boolean;
  } | null;
  connection: "connected" | "unavailable";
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
  | { kind: "resumeLocal" | "stopLocal" | "restartLocal"; runtimeId: string }
  | { kind: "loginBrowser" }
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
