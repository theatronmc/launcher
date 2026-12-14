import {
  isInterfaceLanguage,
  OFFERED_INTERFACE_LANGUAGES,
} from "launcher/shared/core/interface-language.ts";
import { UUID } from "launcher/main/local-servers/local-journal.ts";
import { validLocalPath } from "launcher/main/local-servers/local-filesystem.ts";
import type { LauncherCommand } from "launcher/shared/ipc.ts";
import { MOTD_MAX_LENGTH } from "launcher/shared/local-servers.ts";

const hasCode = (text: string, test: (code: number) => boolean) => {
  for (let index = 0; index < text.length; index++)
    if (test(text.charCodeAt(index))) return true;
  return false;
};

/** No generic HTTP, URL, filesystem or process primitives cross the renderer boundary. */
export function parseCommand(input: unknown): LauncherCommand {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new Error("Invalid request.");
  const v = input as Record<string, unknown>;
  const keys = (...allowed: string[]) =>
    Object.keys(v).every((key) => allowed.includes(key));
  if (
    (v.kind === "state" ||
      v.kind === "localState" ||
      v.kind === "localOptions" ||
      v.kind === "dismissLocalNotice" ||
      v.kind === "logout" ||
      v.kind === "cancelOAuth") &&
    keys("kind")
  )
    return { kind: v.kind };
  if (
    [
      "resumeLocal",
      "stopLocal",
      "restartLocal",
      "consoleState",
      "localSettings",
    ].includes(String(v.kind)) &&
    keys("kind", "runtimeId") &&
    typeof v.runtimeId === "string" &&
    UUID.test(v.runtimeId)
  )
    return {
      kind: v.kind as
        | "resumeLocal"
        | "stopLocal"
        | "restartLocal"
        | "consoleState"
        | "localSettings",
      runtimeId: v.runtimeId,
    };
  if (
    (v.kind === "listLocalDirectory" ||
      v.kind === "openLocalFile" ||
      v.kind === "revealLocalPath") &&
    keys("kind", "runtimeId", "path") &&
    typeof v.runtimeId === "string" &&
    UUID.test(v.runtimeId) &&
    validLocalPath(v.path)
  )
    return { kind: v.kind, runtimeId: v.runtimeId, path: v.path };
  if (
    v.kind === "sendCommand" &&
    keys("kind", "runtimeId", "input") &&
    typeof v.runtimeId === "string" &&
    UUID.test(v.runtimeId) &&
    typeof v.input === "string" &&
    v.input.trim().length > 0 &&
    v.input.length <= 1024 &&
    !hasCode(
      v.input,
      (code) =>
        code < 32 ||
        (code >= 127 && code <= 159) ||
        code === 0x2028 ||
        code === 0x2029,
    )
  )
    return {
      kind: "sendCommand",
      runtimeId: v.runtimeId,
      input: v.input.trim(),
    };
  if (
    v.kind === "setOnlineSharing" &&
    keys("kind", "runtimeId", "enabled") &&
    typeof v.runtimeId === "string" &&
    UUID.test(v.runtimeId) &&
    typeof v.enabled === "boolean"
  )
    return {
      kind: "setOnlineSharing",
      runtimeId: v.runtimeId,
      enabled: v.enabled,
    };
  if (
    v.kind === "setBedrockSupport" &&
    keys("kind", "serverId", "enabled") &&
    typeof v.serverId === "string" &&
    UUID.test(v.serverId) &&
    typeof v.enabled === "boolean"
  )
    return {
      kind: "setBedrockSupport",
      serverId: v.serverId,
      enabled: v.enabled,
    };
  if (
    v.kind === "updateLocalSettings" &&
    keys("kind", "runtimeId", "settings") &&
    typeof v.runtimeId === "string" &&
    UUID.test(v.runtimeId) &&
    v.settings &&
    typeof v.settings === "object" &&
    !Array.isArray(v.settings)
  ) {
    const settings = v.settings as Record<string, unknown>;
    if (
      Object.keys(settings).every((key) =>
        ["onlineMode", "motd"].includes(key),
      ) &&
      typeof settings.onlineMode === "boolean" &&
      typeof settings.motd === "string" &&
      settings.motd.length <= MOTD_MAX_LENGTH &&
      !hasCode(settings.motd, (code) => code < 32 || code === 127)
    )
      return {
        kind: "updateLocalSettings",
        runtimeId: v.runtimeId,
        settings: { onlineMode: settings.onlineMode, motd: settings.motd },
      };
  }
  if (
    v.kind === "createLocal" &&
    keys("kind", "input") &&
    v.input &&
    typeof v.input === "object" &&
    !Array.isArray(v.input)
  ) {
    const input = v.input as Record<string, unknown>;
    if (
      Object.keys(input).every((key) =>
        [
          "requestId",
          "serverId",
          "name",
          "ramMb",
          "targetId",
          "eulaAccepted",
        ].includes(key),
      ) &&
      typeof input.requestId === "string" &&
      UUID.test(input.requestId) &&
      (input.serverId === undefined ||
        (typeof input.serverId === "string" && UUID.test(input.serverId))) &&
      typeof input.targetId === "string" &&
      UUID.test(input.targetId) &&
      typeof input.name === "string" &&
      input.name.trim().length >= 2 &&
      input.name.length <= 120 &&
      !hasCode(input.name, (code) => code < 32) &&
      typeof input.ramMb === "number" &&
      Number.isInteger(input.ramMb) &&
      input.ramMb >= 1024 &&
      input.ramMb <= 1_048_576 &&
      input.ramMb % 256 === 0 &&
      input.eulaAccepted === true
    )
      return {
        kind: "createLocal",
        input: {
          requestId: input.requestId,
          ...(input.serverId ? { serverId: input.serverId } : {}),
          name: input.name.trim(),
          ramMb: input.ramMb,
          targetId: input.targetId,
          eulaAccepted: true,
        },
      };
  }
  // Only a language the launcher offers, which can be fewer than the engine accepts.
  if (
    v.kind === "setLanguage" &&
    keys("kind", "language") &&
    isInterfaceLanguage(v.language) &&
    OFFERED_INTERFACE_LANGUAGES.includes(v.language)
  )
    return { kind: "setLanguage", language: v.language };
  // An address is checked by discovery; here only its size and characters.
  if (
    (v.kind === "discoverInstance" || v.kind === "addProfile") &&
    keys("kind", "address") &&
    typeof v.address === "string" &&
    v.address.trim().length > 0 &&
    v.address.length <= 2048 &&
    !hasCode(v.address, (code) => code < 32 || code === 127)
  )
    return { kind: v.kind, address: v.address.trim() };
  if (
    (v.kind === "selectProfile" || v.kind === "removeProfile") &&
    keys("kind", "profileId") &&
    typeof v.profileId === "string" &&
    UUID.test(v.profileId)
  )
    return { kind: v.kind, profileId: v.profileId };
  // No password ever crosses IPC: sign-in happens in the system browser.
  if (v.kind === "loginBrowser" && keys("kind"))
    return { kind: "loginBrowser" };
  if (v.kind === "openServer") {
    const key = "serverId";
    const id = v[key];
    if (keys("kind", key) && typeof id === "string" && UUID.test(id)) {
      return { kind: v.kind, serverId: id };
    }
  }
  if (
    v.kind === "openWebsite" &&
    keys("kind", "page") &&
    (v.page === "servers" || v.page === "account" || v.page === "eula")
  )
    return { kind: v.kind, page: v.page };
  throw new Error("Invalid request.");
}
