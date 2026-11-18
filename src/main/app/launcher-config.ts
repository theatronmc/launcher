import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  configuredOrigin,
  relayEndpoint,
} from "launcher/main/instance/origins.ts";

export interface LauncherConfig {
  apiOrigin: string;
  webOrigin: string;
  relay: { host: string; port: number; text: string };
  /** A development CA for the relay's certificate; never read in a packaged build. */
  relayCa?: string;
}

/**
 * The endpoints compiled into the build (`config.json`). An unpackaged build may override them
 * from the environment, which is how development points at a local instance and relay.
 */
export async function loadLauncherConfig(
  mainDirectory: string,
  packaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LauncherConfig> {
  const config = JSON.parse(
    await readFile(join(mainDirectory, "config.json"), "utf8"),
  ) as { apiOrigin: string; webOrigin: string; relayEndpoint: string };
  let relayCa: string | undefined;
  if (!packaged) {
    config.apiOrigin = env.LAUNCHER_API_ORIGIN ?? config.apiOrigin;
    config.webOrigin = env.LAUNCHER_WEB_ORIGIN ?? config.webOrigin;
    config.relayEndpoint = env.LAUNCHER_RELAY_ENDPOINT ?? config.relayEndpoint;
    if (env.LAUNCHER_RELAY_CA)
      relayCa = await readFile(env.LAUNCHER_RELAY_CA, "utf8");
  }
  configuredOrigin(config.apiOrigin);
  configuredOrigin(config.webOrigin);
  return {
    apiOrigin: config.apiOrigin,
    webOrigin: config.webOrigin,
    relay: relayEndpoint(config.relayEndpoint),
    relayCa,
  };
}
