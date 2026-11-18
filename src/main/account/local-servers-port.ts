import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type {
  CreateLocalServer,
  LocalConsoleState,
  LocalDirectoryView,
  LocalNotice,
  LocalOptions,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";

export type LocalBinding = "instance" | "earlier";

/** What the launcher asks of the local servers; the app wires the real ones in. */
export interface LocalServersPort {
  readonly recoveryWarning: string | null;
  tenantOf(runtimeId: string): string;
  bindingOf(runtimeId: string): LocalBinding;
  /**
   * The active instance's servers, of `tenantIds` only when given, every earlier one, and any
   * server in use.
   */
  views(tenantIds: readonly string[] | null): LocalServerView[];
  /** How many servers belong to other instances. */
  elsewhere(): number;
  boundTo(instance: Pick<ActiveInstance, "instanceId" | "apiOrigin">): string[];
  forgetRemovedServers(): Promise<void>;
  localNotice(): LocalNotice | null;
  dismissNotice(): void;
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
  /** Whether this server is running, or being prepared or stopped. */
  inUse(runtimeId: string): boolean;
  /**
   * The saved instances and the active profile, whatever its state: its servers stay listed and
   * locally controllable. Refused while a server is in use and the active profile would change.
   */
  bindInstances(
    saved: readonly ActiveInstance[],
    activeProfileId: string | null,
  ): Promise<void>;
  /** While held, no server starts, so none can become busy between the switch check and the switch. */
  holdStarts(held: boolean): void;
}
