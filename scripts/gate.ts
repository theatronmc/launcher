/* The full local check, in the order CI runs it. Stops at the first failing step. */
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

const steps = [
  "check:contract",
  "format:check",
  "typecheck",
  "lint",
  "test",
  "build",
];

for (const step of steps) {
  console.log(`\n== ${step}`);
  const run = Bun.spawn([process.execPath, "run", step], {
    cwd: root,
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await run.exited;
  if (code !== 0) {
    console.error(`\ngate failed at ${step} (exit ${String(code)})`);
    process.exit(code);
  }
}
console.log("\ngate passed");
