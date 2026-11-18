/*
 * Runs the slow tests that `bun test` never picks up: the real Paper and relay processes.
 * Files are `test/*.integration.ts` and `test/*.system.ts`; build the relay first for the latter.
 */
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const files = [
  ...new Bun.Glob("test/*.integration.ts").scanSync({ cwd: root }),
  ...new Bun.Glob("test/*.system.ts").scanSync({ cwd: root }),
].sort();

if (files.length === 0) {
  console.log("No integration or system tests found in test/.");
  process.exit(0);
}

const run = Bun.spawn(
  [
    process.execPath,
    "test",
    "--timeout",
    "300000",
    ...files.map((file) => `./${file}`),
  ],
  { cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit" },
);
process.exit(await run.exited);
