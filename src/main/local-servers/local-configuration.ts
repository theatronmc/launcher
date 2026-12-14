import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import extractZip from "extract-zip";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { log } from "launcher/main/platform/logger.ts";
import { dynmapConfiguration } from "launcher/main/local-servers/dynmap-configuration.ts";
import {
  exists,
  readIfExists,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";
import type { PortAllocator } from "launcher/main/local-servers/local-ports.ts";
import {
  paperGlobalConfiguration,
  replaceSetting,
  serverProperties,
} from "launcher/main/local-servers/server-settings.ts";

const MIB = 1024 * 1024;

/** Writes the files Paper, the plugin and Dynmap read at boot, with the launcher's own values. */
export async function configureServer({
  directory: dir,
  journal: j,
  ports,
  engineOrigin,
  save,
}: {
  directory: string;
  journal: Journal;
  ports: PortAllocator;
  engineOrigin: string;
  save: () => Promise<void>;
}) {
  j.minecraftPort = await ports.allocate(j.minecraftPort, true);
  j.paperPort = await ports.allocate(j.paperPort);
  j.mapPort = await ports.allocate(j.mapPort);
  log.info("local", "Ports assigned", {
    runtime: j.id,
    minecraft: j.minecraftPort,
    paper: j.paperPort,
    map: j.mapPort,
  });
  await save();
  const properties = join(dir, "server.properties");
  await writeFile(
    properties,
    serverProperties(await readIfExists(properties), j.paperPort),
  );
  await mkdir(join(dir, "config"), { recursive: true });
  const paperGlobal = join(dir, "config", "paper-global.yml");
  await writeFile(
    paperGlobal,
    paperGlobalConfiguration(await readIfExists(paperGlobal)),
  );
  await writeFile(
    join(dir, "eula.txt"),
    `# Accepted in Theatron Launcher at ${j.eulaAcceptedAt}\neula=true\n`,
  );
  const pluginDir = join(dir, "plugins", "Theatron");
  await mkdir(pluginDir, { recursive: true });
  const config = join(pluginDir, "config.yml");
  if (!(await exists(config))) {
    const unpack = join(dir, `.kernel-config-${randomUUID()}`);
    try {
      let expandedBytes = 0;
      await extractZip(join(dir, "plugins", "Theatron.jar"), {
        dir: unpack,
        onEntry(entry) {
          expandedBytes += entry.uncompressedSize;
          if (
            expandedBytes > 512 * MIB ||
            ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000
          )
            throw new AuthoredError("Main.local.invalidPluginArchive");
        },
      });
      await writeFile(
        config,
        await readFile(join(unpack, "config.yml"), "utf8"),
      );
    } finally {
      await rm(unpack, { recursive: true, force: true });
    }
  }
  const yaml = replaceSetting(
    await readFile(config, "utf8"),
    "engine-url",
    JSON.stringify(engineOrigin),
    ":",
  );
  await writeFile(config, yaml);
  const mapDir = join(dir, "plugins", "dynmap");
  await mkdir(mapDir, { recursive: true });
  const mapFile = join(mapDir, "configuration.txt");
  const map = dynmapConfiguration(await readIfExists(mapFile), j.mapPort);
  // Tiles drawn under the old two-key stub used another template and scale; mixing them with
  // stock tiles in the same `flat` directory would corrupt the map, so they are re-rendered.
  if (map.staleTiles)
    await rm(join(mapDir, "web", "tiles"), { recursive: true, force: true });
  await writeFile(mapFile, map.text);
}
