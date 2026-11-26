/*
 * Shared by `test.ts` and `test-integration.ts`. A file named `*.posix.*` runs everywhere but
 * Windows and `*.win32.*` only on Windows, so the other platform never registers it.
 */
import { resolve } from "node:path";

export const root = resolve(import.meta.dir, "..");

export function platformFiles(patterns: string[]): string[] {
  const excluded = process.platform === "win32" ? ".posix." : ".win32.";
  return patterns
    .flatMap((pattern) => [...new Bun.Glob(pattern).scanSync({ cwd: root })])
    .filter((file) => !file.includes(excluded))
    .sort();
}

export async function runTests(files: string[], timeoutMs: number) {
  const run = Bun.spawn(
    [
      process.execPath,
      "test",
      "--timeout",
      String(timeoutMs),
      ...files.map((file) => `./${file}`),
    ],
    { cwd: root, stdin: "ignore", stdout: "inherit", stderr: "inherit" },
  );
  return run.exited;
}
