import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isRecord } from "launcher/shared/core/guards.ts";
import {
  configuredOrigin,
  enteredOrigin,
} from "launcher/main/instance/origins.ts";

export interface LauncherConfig {
  /** The instance offered on first run; null asks for an address. */
  defaultInstance: string | null;
  /**
   * The API origin earlier launchers were compiled for, which proves their saved session belongs
   * to the default instance.
   */
  legacyApiOrigin: string | null;
  /** A development CA for the relay's certificate; never read in a packaged build. */
  relayCa?: string;
}

/** A configured instance address as its origin, null when unset; `source` names it in the error. */
export function instanceOrigin(value: unknown, source: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  const entered = typeof value === "string" ? enteredOrigin(value) : null;
  if (!entered?.ok)
    throw new Error(`${source} is not an address: ${JSON.stringify(value)}`);
  return entered.origin;
}

/**
 * What the build compiled in (`config.json`). An unpackaged build may override the default
 * instance and add a relay CA from the environment, which is how development reaches a local
 * instance.
 */
export async function loadLauncherConfig(
  mainDirectory: string,
  packaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
): Promise<LauncherConfig> {
  const config = JSON.parse(
    await readFile(join(mainDirectory, "config.json"), "utf8"),
  ) as unknown;
  if (!isRecord(config)) throw new Error("Invalid launcher config.json");
  let defaultInstance = instanceOrigin(
    config.defaultInstance,
    "defaultInstance in config.json",
  );
  let relayCa: string | undefined;
  if (!packaged) {
    if (env.LAUNCHER_DEFAULT_INSTANCE !== undefined)
      defaultInstance = instanceOrigin(
        env.LAUNCHER_DEFAULT_INSTANCE,
        "LAUNCHER_DEFAULT_INSTANCE",
      );
    if (env.LAUNCHER_RELAY_CA)
      relayCa = await readFile(env.LAUNCHER_RELAY_CA, "utf8");
  }
  return {
    defaultInstance,
    legacyApiOrigin:
      typeof config.legacyApiOrigin === "string"
        ? configuredOrigin(config.legacyApiOrigin)
        : null,
    relayCa,
  };
}
