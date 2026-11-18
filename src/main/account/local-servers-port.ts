import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type {
  CreateLocalServer,
  LocalConsoleState,
  LocalDirectoryView,
  LocalOptions,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";

/** What the launcher client asks of the local servers; the app wires the real ones in. */
export interface LocalServersPort {
  readonly recoveryWarning: string | null;
  tenantOf(runtimeId: string): string;
  views(tenantIds: readonly string[]): LocalServerView[];
  filesystem(runtimeId: string): {
    list(runtimeId: string, path: string): Promise<LocalDirectoryView>;
    open(path: string, reveal?: boolean): Promise<void>;
  };
  consoleState(runtimeId: string): LocalConsoleState;
  settings(runtimeId: string): Promise<LocalServerSettings>;
  updateSettings(
    runtimeId: string,
    settings: LocalServerSettings,
  ): Promise<LocalServerSettings>;
  sendCommand(runtimeId: string, input: string): void;
  options(catalog: PluginReleaseDownload[]): LocalOptions;
  create(
    tenantId: string,
    input: CreateLocalServer,
    target: PluginReleaseDownload,
  ): Promise<void>;
  setOnlineSharing(runtimeId: string, enabled: boolean): Promise<void>;
  resume(runtimeId: string): void;
  requestControl(runtimeId: string, action: "stop" | "restart"): void;
  accountChanged(signedIn: boolean): void;
  /** Whether any server is running, or being prepared or stopped. */
  busy(): boolean;
  /** The instance servers are configured and shared for; null while no instance is usable. */
  bindInstance(instance: ActiveInstance | null): void;
}
