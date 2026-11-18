import { existsSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";
import {
  configuredOrigin,
  enteredOrigin,
} from "launcher/main/instance/origins.ts";

const root = resolve(import.meta.dir, "..");
const release = process.argv.includes("--release");

/*
 * A development build offers the core's dev panel and migrates sessions of earlier dev builds; a
 * release offers only what its environment names.
 */
const defaultInstance =
  process.env.LAUNCHER_DEFAULT_INSTANCE ??
  (release ? undefined : "http://localhost:5173");
const legacyApiOrigin =
  process.env.LAUNCHER_LEGACY_API_ORIGIN ??
  (release ? undefined : "http://localhost:3000");

function origin(value: string | undefined): string | null {
  if (!value) return null;
  const entered = enteredOrigin(value);
  if (!entered.ok)
    throw new Error(`LAUNCHER_DEFAULT_INSTANCE is not an address: ${value}`);
  return entered.origin;
}

const config = {
  defaultInstance: origin(defaultInstance),
  legacyApiOrigin: legacyApiOrigin ? configuredOrigin(legacyApiOrigin) : null,
};

const outDir = join(root, "dist", "main");
await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "config.json"), JSON.stringify(config));
await copyFile(
  join(root, "build", "icons", "theatron-mark.png"),
  join(outDir, "tray.png"),
);

const result = await Bun.build({
  entrypoints: [
    join(root, "src/main/app/main.ts"),
    join(root, "src/main/paper/paper-worker.ts"),
    join(root, "src/preload/preload.ts"),
  ],
  outdir: outDir,
  target: "node",
  format: "cjs",
  external: ["electron"],
  naming: "[name].cjs",
});
if (!result.success)
  throw new Error(result.logs.map((log) => log.message).join("\n"));

if (existsSync(join(root, "src/renderer/index.html")))
  await build({ configFile: join(root, "vite.config.ts") });
else
  console.warn(
    "src/renderer/index.html not found; the renderer was not built.",
  );
