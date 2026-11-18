import type { LauncherBridge } from "launcher/shared/ipc.ts";

declare global {
  interface Window {
    /** The IPC bridge the preload script exposes. */
    launcher: LauncherBridge;
  }
}
