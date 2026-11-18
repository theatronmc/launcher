import { DYNMAP_DEFAULT_CONFIGURATION } from "launcher/main/local-servers/dynmap-default-configuration.ts";
import { replaceSetting } from "launcher/main/local-servers/server-settings.ts";

/**
 * Dynmap's `configuration.txt` for a local server: the stock file (seeded when absent, and in
 * place of a launcher-written two-key stub) with the web server pinned to loopback on `port`.
 */
export function dynmapConfiguration(current: string | null, port: number) {
  const staleTiles =
    current
      ?.split("\n")
      .filter((line) => line.trim())
      .every((line) => /^webserver-(bindaddress|port)\s*:/.test(line)) ?? false;
  let text =
    current === null || staleTiles ? DYNMAP_DEFAULT_CONFIGURATION : current;
  text = replaceSetting(text, "webserver-bindaddress", "127.0.0.1", ":");
  text = replaceSetting(text, "webserver-port", String(port), ":");
  return { text, staleTiles };
}
