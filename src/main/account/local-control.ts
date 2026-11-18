import type { LauncherCommand, LauncherState } from "launcher/shared/ipc.ts";
import type {
  LocalDirectoryView,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";
import type { LocalServersPort } from "launcher/main/account/local-servers-port.ts";

/**
 * What works from a server's journal and files alone, signed in or not, whatever the state of its
 * instance: stopping it, its console, its settings and its files.
 */
const LOCAL_CONTROL = [
  "localState",
  "dismissLocalNotice",
  "consoleState",
  "sendCommand",
  "localSettings",
  "updateLocalSettings",
  "listLocalDirectory",
  "openLocalFile",
  "revealLocalPath",
  "stopLocal",
  "restartLocal",
] as const;

export type LocalControlCommand = Extract<
  LauncherCommand,
  { kind: (typeof LOCAL_CONTROL)[number] }
>;

export function isLocalControl(
  command: LauncherCommand,
): command is LocalControlCommand {
  return (LOCAL_CONTROL as readonly string[]).includes(command.kind);
}

export interface LocalControlOutput {
  directory?: LocalDirectoryView;
  settings?: LocalServerSettings;
  console?: NonNullable<LauncherState["localConsole"]>;
}

/** The open console, only while its server is still listed. */
export function listedConsole(
  console: LauncherState["localConsole"],
  servers: readonly LocalServerView[],
): LauncherState["localConsole"] {
  return console && servers.some((server) => server.id === console.runtimeId)
    ? console
    : null;
}

/** Runs a local command; the caller has already decided the server may be controlled. */
export async function controlLocally(
  local: LocalServersPort,
  command: LocalControlCommand,
): Promise<LocalControlOutput> {
  switch (command.kind) {
    case "localState":
      return {};
    case "dismissLocalNotice":
      local.dismissNotice();
      return {};
    case "listLocalDirectory":
      return {
        directory: await local
          .filesystem(command.runtimeId)
          .list(command.runtimeId, command.path),
      };
    case "openLocalFile":
    case "revealLocalPath":
      await local
        .filesystem(command.runtimeId)
        .open(command.path, command.kind === "revealLocalPath");
      return {};
    case "localSettings":
      return { settings: await local.settings(command.runtimeId) };
    case "updateLocalSettings":
      return {
        settings: await local.updateSettings(
          command.runtimeId,
          command.settings,
        ),
      };
    case "consoleState":
    case "sendCommand":
      if (command.kind === "sendCommand")
        local.sendCommand(command.runtimeId, command.input);
      return {
        console: {
          runtimeId: command.runtimeId,
          ...local.consoleState(command.runtimeId),
        },
      };
    case "stopLocal":
    case "restartLocal":
      local.requestControl(
        command.runtimeId,
        command.kind === "stopLocal" ? "stop" : "restart",
      );
      return {};
  }
}
