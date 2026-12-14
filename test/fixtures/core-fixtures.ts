import { readFileSync } from "node:fs";

/** Reads and parses a JSON file under `test/fixtures/core/`. */
export function readCoreFixture(path: string): unknown {
  return JSON.parse(
    readFileSync(new URL(`./core/${path}`, import.meta.url), "utf8"),
  );
}
