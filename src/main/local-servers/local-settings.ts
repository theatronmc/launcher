import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { LocalServerSettings } from "launcher/shared/local-servers.ts";
import { readIfExists } from "launcher/main/local-servers/local-journal.ts";
import {
  readServerSettings,
  writeServerSettings,
} from "launcher/main/local-servers/server-settings.ts";

function propertiesFile(directory: string): string {
  return join(directory, "server.properties");
}

export async function readLocalSettings(
  directory: string,
): Promise<LocalServerSettings> {
  return readServerSettings(
    (await readIfExists(propertiesFile(directory))) ?? "",
  );
}

export async function writeLocalSettings(
  directory: string,
  settings: LocalServerSettings,
): Promise<LocalServerSettings> {
  const file = propertiesFile(directory);
  const text = writeServerSettings((await readIfExists(file)) ?? "", settings);
  await writeFile(file, text);
  return readServerSettings(text);
}
