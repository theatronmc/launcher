/*
 * The full local check, in the order CI runs it. Stops at the first failing step.
 *
 * The build step is skipped while the main entry point does not exist yet.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");

const steps = [
  { name: "format:check" },
  { name: "typecheck" },
  { name: "lint" },
  { name: "test" },
  {
    name: "build",
    skip: !existsSync(resolve(root, "src/main/app/main.ts"))
      ? "src/main/app/main.ts does not exist yet"
      : undefined,
  },
];

for (const step of steps) {
  if (step.skip) {
    console.log(`\n== ${step.name}: skipped (${step.skip})`);
    continue;
  }
  console.log(`\n== ${step.name}`);
  const run = Bun.spawn([process.execPath, "run", step.name], {
    cwd: root,
    stdin: "ignore",
    stdout: "inherit",
    stderr: "inherit",
  });
  const code = await run.exited;
  if (code !== 0) {
    console.error(`\ngate failed at ${step.name} (exit ${String(code)})`);
    process.exit(code);
  }
}
console.log("\ngate passed");
