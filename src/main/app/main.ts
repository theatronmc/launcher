import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  nativeImage,
  session,
  shell,
  Tray,
  utilityProcess,
} from "electron";
import { arch, freemem, platform, release, totalmem } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { IPC_CHANNEL, SYSTEM_LANGUAGES_CHANNEL } from "launcher/shared/ipc.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import { LauncherHost } from "launcher/main/app/launcher-host.ts";
import { endStoredSession } from "launcher/main/account/end-stored-session.ts";
import { NativeOAuth } from "launcher/main/account/native-oauth.ts";
import {
  moveLegacySession,
  sessionStore,
} from "launcher/main/account/session-store.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import { loadLauncherConfig } from "launcher/main/app/launcher-config.ts";
import { buildMenus } from "launcher/main/app/menus.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import {
  isTrustedSender,
  permissionGranted,
  restrictNavigation,
  windowOptions,
} from "launcher/main/app/window.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { utilityWorkerHost } from "launcher/main/app/utility-worker-host.ts";
import { freeDiskMb } from "launcher/main/platform/disk-space.ts";
import { setMainLanguage, t } from "launcher/main/platform/language.ts";
import {
  FileLog,
  log,
  setLogSink,
  setServerLogOpener,
} from "launcher/main/platform/logger.ts";
import { secretFile } from "launcher/main/platform/secret-file.ts";

app.setName("Theatron Launcher");
// Isolated test data never applies to packaged builds.
if (!app.isPackaged && process.env.LAUNCHER_USER_DATA)
  app.setPath("userData", process.env.LAUNCHER_USER_DATA);

if (!app.requestSingleInstanceLock()) app.quit();
else start();

function start(): void {
  const logDirectory = join(app.getPath("userData"), "logs");
  try {
    setLogSink(FileLog.open(logDirectory));
  } catch {
    // An unwritable log directory must not stop the launcher.
  }
  setServerLogOpener((directory) => FileLog.open(directory));
  const openLogs = () => void shell.openPath(logDirectory);
  const MIB = 1024 ** 2;
  log.info("launcher", "Starting", {
    version: app.getVersion(),
    packaged: app.isPackaged,
    electron: process.versions.electron,
    node: process.versions.node,
    os: `${platform()} ${release()}`,
    arch: arch(),
    ramMb: Math.round(totalmem() / MIB),
    freeRamMb: Math.round(freemem() / MIB),
    locale: app.getLocale(),
  });
  // A monitor observes an uncaught exception without changing how Electron handles it.
  process.on("uncaughtExceptionMonitor", (error) => {
    log.error("launcher", "Uncaught exception", { error });
  });
  // Deliberately a handler: a stray rejection is logged and never fatal, so a background
  // bug cannot take down the process that supervises running servers.
  process.on("unhandledRejection", (reason) => {
    log.error("launcher", "Unhandled promise rejection", { error: reason });
    console.error("Unhandled promise rejection:", reason);
  });

  let window: BrowserWindow | null = null;
  let tray: Tray | null = null;
  const focus = () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  };
  app.on("second-instance", focus);
  const menus = () => {
    buildMenus({ tray, focus, openLogs });
  };

  app
    .whenReady()
    .then(async () => {
      const mainDirectory = join(app.getAppPath(), "dist/main");
      const config = await loadLauncherConfig(mainDirectory, app.isPackaged);
      const userData = app.getPath("userData");
      log.info("launcher", "Configured", {
        defaultInstance: config.defaultInstance,
        freeDiskMb: await freeDiskMb(userData).catch(() => null),
      });
      const legacySessionFile = join(userData, "session.enc");
      const profiles = new InstanceProfiles({
        directory: userData,
        legacySession: {
          file: legacySessionFile,
          defaultInstance: config.defaultInstance,
          apiOrigin: config.legacyApiOrigin,
          moveTo: (directory, apiOrigin) =>
            moveLegacySession(
              secretFile(legacySessionFile),
              sessionStore(directory, secretFile),
              apiOrigin,
            ),
        },
      });
      const openExternal = (url: string) => shell.openExternal(url);
      const languageHooks = {
        system: () => app.getPreferredSystemLanguages(),
        changed: menus,
      };
      const host = new LauncherHost({
        profiles,
        parseCommand,
        defaultInstance: config.defaultInstance,
        languageHooks,
        endSession: (profile) =>
          endStoredSession(
            sessionStore(profiles.directoryOf(profile.id), secretFile),
            profile.apiOrigin,
          ),
        createClient: (profile) =>
          new LauncherClient({
            config: {
              apiOrigin: profile.apiOrigin,
              panelOrigin: profile.panelOrigin,
            },
            store: sessionStore(profiles.directoryOf(profile.id), secretFile),
            parseCommand,
            openExternal,
            oauth: new NativeOAuth(profile.apiOrigin, openExternal),
            languageHooks,
          }),
      });
      app.on("before-quit", () => {
        host.cancelSignIn();
      });
      // Before anyone signs in the launcher speaks the system's language.
      setMainLanguage(host.language());
      void host.initialize();
      const local = new LocalServers({
        root: join(userData, "local-servers"),
        cloud: host.runtimeCloud(),
        secret: secretFile,
        worker: utilityWorkerHost(
          join(mainDirectory, "paper-worker.cjs"),
          (...fork) => utilityProcess.fork(...fork),
        ),
        fileOpener: {
          openPath: (path) => shell.openPath(path),
          showItemInFolder: (path) => {
            shell.showItemInFolder(path);
          },
        },
        relayCa: config.relayCa,
        legacyApiOrigin: config.legacyApiOrigin,
      });
      await local.initialize();
      void host.attachLocalServers(local).catch((error: unknown) => {
        log.error("local", "Local servers not bound to the instances", {
          error,
        });
      });

      let exiting = false;
      let stopping = false;
      app.on("before-quit", (event) => {
        if (exiting) return;
        event.preventDefault();
        if (stopping) return;
        stopping = true;
        log.info("launcher", "Quitting: stopping local servers");
        void local
          .shutdown()
          .then(() => {
            log.info("launcher", "Local servers stopped; exiting");
            exiting = true;
            tray?.destroy();
            tray = null;
            app.quit();
          })
          .catch(async (error: unknown) => {
            log.error("launcher", "Shutdown did not complete", { error });
            focus();
            const choice = await dialog.showMessageBox({
              type: "warning",
              title: t("Main.native.shutdownTitle"),
              message: t("Main.native.shutdownMessage"),
              detail:
                error instanceof Error
                  ? error.message
                  : t("Main.native.shutdownDetail"),
              buttons: [
                t("Main.native.shutdownRetry"),
                t("Main.native.shutdownStay"),
              ],
              defaultId: 0,
              cancelId: 1,
              noLink: true,
            });
            stopping = false;
            if (choice.response === 0) app.quit();
          });
      });

      const rendererUrl = pathToFileURL(
        join(mainDirectory, "../renderer/index.html"),
      ).href;
      // Persist UI preferences (e.g. sound). Auth tokens remain in the encrypted main-process store.
      const rendererSession = session.fromPartition(
        "persist:launcher-renderer",
      );
      rendererSession.setPermissionRequestHandler(
        (_contents, permission, callback) => {
          callback(permissionGranted(permission));
        },
      );
      rendererSession.setPermissionCheckHandler((_contents, permission) =>
        permissionGranted(permission),
      );
      const mainWindow = new BrowserWindow(
        windowOptions(join(mainDirectory, "preload.cjs"), rendererSession),
      );
      window = mainWindow;
      mainWindow.webContents.on("render-process-gone", (_event, details) => {
        log.error("window", "Renderer process gone", {
          reason: details.reason,
          exitCode: details.exitCode,
        });
      });
      mainWindow.on("unresponsive", () => {
        log.warn("window", "Window unresponsive");
      });
      mainWindow.on("responsive", () => {
        log.info("window", "Window responsive again");
      });
      mainWindow.on("close", (event) => {
        if (exiting) return;
        event.preventDefault();
        mainWindow.hide();
      });
      const trayIcon = nativeImage
        .createFromPath(join(mainDirectory, "tray.png"))
        .resize({ width: process.platform === "darwin" ? 18 : 24 });
      if (process.platform === "darwin") trayIcon.setTemplateImage(true);
      tray = new Tray(trayIcon);
      tray.setToolTip("Theatron Launcher");
      tray.on("click", focus);
      menus();
      restrictNavigation(mainWindow.webContents);

      ipcMain.handle(IPC_CHANNEL, (event, command: unknown) => {
        if (!isTrustedSender(event, window, rendererUrl)) {
          log.warn("ipc", "Rejected IPC from an untrusted sender", {
            url: event.senderFrame?.url,
          });
          throw new Error("Untrusted launcher IPC sender");
        }
        return host.invoke(command);
      });
      // Read synchronously by the preload, so the first paint already speaks the right language.
      ipcMain.on(SYSTEM_LANGUAGES_CHANNEL, (event) => {
        event.returnValue = isTrustedSender(event, window, rendererUrl)
          ? app.getPreferredSystemLanguages()
          : [];
      });
      // Development watch and OS termination use the same graceful exit path as Quit.
      process.on("SIGTERM", () => {
        app.quit();
      });
      process.on("SIGINT", () => {
        app.quit();
      });
      await mainWindow.loadURL(rendererUrl);
      app.on("activate", focus);
    })
    .catch((error: unknown) => {
      log.error("launcher", "Startup failed", { error });
      console.error(
        "Launcher startup failed:",
        error instanceof Error ? error.message : "Unknown startup error",
      );
      app.quit();
    });
}
