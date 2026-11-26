/*
 * The default suite: unit tests next to the code and `test/*.test.ts`. A file named `*.posix.test.ts`
 * runs everywhere but Windows, and `*.win32.test.ts` only on Windows, so the other platform never
 * registers it.
 */
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const excluded = process.platform === "win32" ? ".posix." : ".win32.";
const files = [
  ...new Bun.Glob("src/**/*.test.ts").scanSync({ cwd: root }),
  ...new Bun.Glob("test/*.test.ts").scanSync({ cwd: root }),
]
  .filter((file) => !file.includes(excluded))
  .sort();

const run = Bun.spawn(
  [
    process.execPath,
    "test",
    "--timeout",
    "60000",
    ...files.map((file) => `./${file}`),
  ],
  { cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit" },
);
process.exit(await run.exited);
