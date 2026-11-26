/**
 * The launcher half of the clean-runtime rehearsal: a real Paper, a real plugin and a running
 * engine, driven through `LocalServers` and `LauncherClient` by `fixtures/full-local-driver.ts`.
 *
 * The engine half is the core repository's `bun run rehearsal:launcher`: it starts an engine on
 * loopback with persistent instance trust, a locally built `local-unverified` plugin release and two
 * admins of one workspace, and writes `fixture.json` (see `Fixture` in the driver) into a folder.
 * With `--run-launcher <this checkout>` it runs this half itself; otherwise it prints the folder, and
 *
 *   bun run build
 *   LAUNCHER_FULL_FIXTURE_ROOT=<folder> bun run test:rehearsal
 *
 * `LAUNCHER_FIXTURE_LOST_ENROLLMENT_REPLY=true` drops the first enrollment reply to check the retry.
 * Takes up to 20 minutes and downloads Java, Paper and the plugin's providers; never part of the
 * gates.
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const launcher = resolve(import.meta.dirname, "..");
const folder = process.env.LAUNCHER_FULL_FIXTURE_ROOT;
if (!folder)
  throw new Error("Set LAUNCHER_FULL_FIXTURE_ROOT to the fixture folder.");

const driver = join(folder, "driver.mjs");
const bundled = await Bun.build({
  entrypoints: [join(launcher, "test/fixtures/full-local-driver.ts")],
  target: "node",
  format: "esm",
  outdir: folder,
  naming: "driver.mjs",
});
if (!bundled.success)
  throw new Error(bundled.logs.map((log) => log.message).join("\n"));

const { stdout } = await exec("node", [driver, folder], {
  env: {
    ...process.env,
    LAUNCHER_FIXTURE_WORKER: join(launcher, "dist/main/paper-worker.cjs"),
  },
  timeout: 18 * 60_000,
  maxBuffer: 1024 * 1024,
});
process.stdout.write(stdout);

const result = JSON.parse(
  await readFile(join(folder, "driver-result.json"), "utf8"),
) as { passed: boolean };
assert.equal(result.passed, true);
console.log(`Clean runtime rehearsal passed: ${folder}`);
