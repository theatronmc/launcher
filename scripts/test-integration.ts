/*
 * Runs the tests that need more than the default suite's environment: a JDK (`LAUNCHER_TEST_JAVA_HOME`
 * or `JAVA_HOME`), a LAN address, a built relay (`cargo build` in the relay repository, or `RELAY_BIN`)
 * and the real Paper suite (`LAUNCHER_REAL_PAPER=true` plus a plugin built in the core checkout).
 * Files are `test/*.integration.ts` and `test/*.system.ts`. A missing prerequisite fails the run
 * with a message naming it; nothing here skips.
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
