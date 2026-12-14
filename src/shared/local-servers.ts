export interface CreateLocalServer {
  requestId: string;
  serverId?: string;
  name: string;
  ramMb: number;
  targetId: string;
  eulaAccepted: true;
}

export interface LocalTarget {
  id: string;
  minecraftVersion: string;
  pluginVersion: string;
  javaVersion: number;
  recommended: boolean;
}

export interface LocalOptions {
  targets: LocalTarget[];
  maxRamMb: number;
  allocatedRamMb: number;
  recommendedRamMb: number;
}

export type LocalPhase =
  | "admitting"
  | "downloading"
  | "preparing"
  | "starting"
  | "linking"
  | "provisioning"
  | "restarting"
  | "ready"
  | "stopping"
  | "stopped"
  | "failed";

/** Why Online Sharing stopped by itself, shown with the switch. */
export type SharingStopReason =
  | "signed_out"
  | "not_allowed"
  | "taken_over"
  | "other_instance"
  | "address_in_use"
  | "bad_token"
  | "server_stopped";

export type SharingState =
  | { kind: "off" }
  | { kind: "connecting" }
  | {
      kind: "active";
      address: string;
      /** The Bedrock Relay Port while Bedrock Support is on: players type `address:port`. */
      bedrockPort?: number;
    }
  | { kind: "reconnecting" }
  | { kind: "stopped"; reason: SharingStopReason };

/** Earlier launchers' servers that now appear under the saved instance that admitted them. */
export interface LocalNotice {
  count: number;
  host: string;
}

export interface LocalServerView {
  id: string;
  /**
   * Created by an earlier launcher and not yet bound to a saved instance: only local actions
   * (stop, console, files, settings) apply to it.
   */
  earlier: boolean;
  serverId: string | null;
  name: string;
  minecraftVersion: string;
  ramMb: number;
  phase: LocalPhase;
  progress: number | null;
  message: string | null;
  address: string | null;
  /** The same port on this computer's LAN IPv4, when it has one. */
  lanAddress: string | null;
  running: boolean;
  paperReady: boolean;
  linked: boolean;
  complete: boolean;
  busy: boolean;
  onlineSharing: boolean;
  sharing: SharingState;
  /** Non-blocking: what the instance now says about the plugin this server runs. */
  pluginNotice: string | null;
}

/** The `server.properties` keys the settings panel edits; the file stays their only store. */
export interface LocalServerSettings {
  onlineMode: boolean;
  motd: string;
}

export const MOTD_MAX_LENGTH = 150;

export interface LocalConsoleState {
  lines: string[];
  running: boolean;
  paperReady: boolean;
}

export interface LocalDirectoryView {
  runtimeId: string;
  path: string;
  entries: {
    name: string;
    path: string;
    kind: "directory" | "file";
    size: number | null;
    modifiedAt: string;
    action: "open" | "reveal" | null;
  }[];
  truncated: boolean;
}
