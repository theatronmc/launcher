import { existsSync } from "node:fs";
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";
import {
  configuredOrigin,
  relayEndpoint,
} from "launcher/main/instance/origins.ts";

const root = resolve(import.meta.dir, "..");
const release = process.argv.includes("--release");

const apiOrigin = process.env.LAUNCHER_API_ORIGIN;
const webOrigin = process.env.LAUNCHER_WEB_ORIGIN;
const relay = process.env.LAUNCHER_RELAY_ENDPOINT;
if (release) {
  const missing = [
    ["LAUNCHER_API_ORIGIN", apiOrigin],
    ["LAUNCHER_WEB_ORIGIN", webOrigin],
    ["LAUNCHER_RELAY_ENDPOINT", relay],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0)
    throw new Error(
      `A release build needs ${missing.join(", ")}: without them the app would ship pointing at localhost.`,
    );
}

const config = {
  apiOrigin: configuredOrigin(apiOrigin ?? "http://localhost:3000"),
  webOrigin: configuredOrigin(webOrigin ?? "http://localhost:3001"),
  relayEndpoint: relayEndpoint(relay ?? "localhost:7443").text,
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
