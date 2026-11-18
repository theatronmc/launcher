import type {
  BrowserWindowConstructorOptions,
  Session,
  WebContents,
} from "electron";

/**
 * The window's options. The renderer is a sandboxed page with no Node: it reaches the main process
 * only through the preload bridge.
 */
export function windowOptions(
  preload: string,
  session: Session,
): BrowserWindowConstructorOptions {
  return {
    width: 1120,
    height: 780,
    minWidth: 820,
    minHeight: 600,
    title: "Theatron Launcher",
    webPreferences: {
      preload,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      session,
    },
  };
}

/** The one grant: copying the Public Address. Reading the clipboard stays refused. */
export function permissionGranted(permission: string): boolean {
  return permission === "clipboard-sanitized-write";
}

/** The renderer never opens windows, navigates away or embeds webviews. */
export function restrictNavigation(contents: WebContents): void {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event) => {
    event.preventDefault();
  });
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
}

export interface IpcSender {
  sender: WebContents;
  senderFrame: { url: string } | null;
}

/** Only the launcher's own page, in the window's top frame, may call into the main process. */
export function isTrustedSender(
  event: IpcSender,
  window: { webContents: WebContents } | null,
  rendererUrl: string,
): boolean {
  return (
    window !== null &&
    event.sender === window.webContents &&
    event.senderFrame !== null &&
    event.senderFrame === window.webContents.mainFrame &&
    event.senderFrame.url === rendererUrl
  );
}
