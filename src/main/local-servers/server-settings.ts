import type { LocalServerSettings } from "launcher/shared/local-servers.ts";

/**
 * `server.properties` for a local server. The bind address and port are the launcher's (it
 * allocates the port and shows the address), so they are pinned on every start. The safety
 * defaults are only seeded when the key is absent — on a new server, before Paper's first boot
 * writes the full file — so an operator's edit (e.g. `online-mode=false` for a custom client)
 * survives restarts.
 */
export function serverProperties(current: string | null, port: number) {
  let text = current ?? "";
  for (const [key, value] of Object.entries({
    "online-mode": "true",
    "enable-rcon": "false",
    "enable-query": "false",
  }))
    if (!new RegExp(`^${key}\\s*=`, "m").test(text))
      text = replaceSetting(text, key, value, "=");
  text = replaceSetting(text, "server-ip", "127.0.0.1", "=");
  return replaceSetting(text, "server-port", String(port), "=");
}

/**
 * `config/paper-global.yml` with PROXY protocol on: Paper sits behind the front door on every
 * Launcher-managed Server. Before the first boot the file holds only this key, and Paper merges its
 * defaults around it; afterwards the one line is edited in place.
 */
export function paperGlobalConfiguration(current: string | null): string {
  const setting = "  proxy-protocol: true";
  const lines = (current ?? "").split("\n");
  const block = lines.findIndex((line) => /^proxies:\s*$/.test(line));
  if (block < 0)
    return `${current?.trim() ? `${current.trimEnd()}\n` : ""}proxies:\n${setting}\n`;
  const end = lines.findIndex(
    (line, index) => index > block && /^\S/.test(line),
  );
  const at = lines.findIndex(
    (line, index) =>
      index > block &&
      (end < 0 || index < end) &&
      /^ {2}proxy-protocol\s*:/.test(line),
  );
  if (at < 0) lines.splice(block + 1, 0, setting);
  else lines[at] = lines[at]?.endsWith("\r") ? `${setting}\r` : setting;
  return lines.join("\n");
}

/** Vanilla's value when the key is absent — what Paper writes on first boot. */
const DEFAULT_MOTD = "A Minecraft Server";

/** The settings panel's keys as Paper reads them (Java `Properties`, so `\uXXXX` escapes). */
export function readServerSettings(text: string): LocalServerSettings {
  // Java `Properties` keeps the last line for a repeated key, and the server reads a boolean as
  // `Boolean.parseBoolean`: anything but "true" is false.
  const value = (key: string) => {
    const raw = [...text.matchAll(new RegExp(`^${key}\\s*=(.*)$`, "gm"))].at(
      -1,
    )?.[1];
    return raw === undefined ? undefined : unescapeProperty(raw.trimStart());
  };
  const onlineMode = value("online-mode");
  return {
    onlineMode:
      onlineMode === undefined || onlineMode.trim().toLowerCase() === "true",
    motd: value("motd") ?? DEFAULT_MOTD,
  };
}

export function writeServerSettings(
  text: string,
  settings: LocalServerSettings,
): string {
  text = replaceSetting(text, "online-mode", String(settings.onlineMode), "=");
  return replaceSetting(text, "motd", escapeProperty(settings.motd), "=");
}

function unescapeProperty(raw: string): string {
  return raw.replace(/\\(u[\da-fA-F]{4}|.)/g, (_, escape: string) =>
    escape.length === 5
      ? String.fromCharCode(Number.parseInt(escape.slice(1), 16))
      : ({ t: "\t", n: "\n", r: "\r", f: "\f" }[escape] ?? escape),
  );
}

/** `Properties.store`'s value encoding: ASCII only, with the separators and a leading space escaped. */
function escapeProperty(value: string): string {
  return value
    .split("")
    .map((unit, index) => {
      const code = unit.charCodeAt(0);
      if (unit === " " && index === 0) return "\\ ";
      if ("\\=:#!".includes(unit)) return `\\${unit}`;
      if (code < 0x20 || code > 0x7e)
        return `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
      return unit;
    })
    .join("");
}

export function replaceSetting(
  text: string,
  key: string,
  value: string,
  separator: "=" | ":",
) {
  // Every occurrence: a hand-edited file may repeat a key, and the reader keeps the last one.
  const pattern = new RegExp(`^${key}\\s*${separator}.*$`, "gm");
  const line = `${key}${separator}${separator === ":" ? " " : ""}${value}`;
  return pattern.test(text)
    ? text.replace(pattern, () => line)
    : `${text.trimEnd()}\n${line}\n`;
}
