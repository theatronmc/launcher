import { contextBridge, ipcRenderer } from "electron";
import {
  IPC_CHANNEL,
  SYSTEM_LANGUAGES_CHANNEL,
  type LauncherBridge,
} from "launcher/shared/ipc.ts";
const bridge: LauncherBridge = {
  invoke: (command) => ipcRenderer.invoke(IPC_CHANNEL, command),
  systemLanguages: Object.freeze(
    (ipcRenderer.sendSync(SYSTEM_LANGUAGES_CHANNEL) as string[]).slice(),
  ),
};
contextBridge.exposeInMainWorld("launcher", Object.freeze(bridge));
