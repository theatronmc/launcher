import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import en from "launcher/shared/i18n/en.json";

function keys(catalog: object, prefix = ""): string[] {
  return Object.entries(catalog).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return typeof value === "string" ? [path] : keys(value as object, path);
  });
}

function sources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.includes(".test.")
      ? [readFileSync(path, "utf8")]
      : [];
  });
}

test("the English catalog has no key the launcher never reads", () => {
  const code = sources(join(import.meta.dir, "..", "src")).join("\n");
  // `Main.worker.<code>` is built from the worker's typed list of error codes.
  const unused = keys(en).filter(
    (key) =>
      !code.includes(`"${key}"`) &&
      !(key.startsWith("Main.worker.") && code.includes("Main.worker.${")),
  );
  expect(unused).toEqual([]);
});
