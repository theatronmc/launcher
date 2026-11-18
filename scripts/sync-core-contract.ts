/*
 * Refreshes the core contract fixtures from a sibling Theatron checkout. Nothing here is needed to
 * build or test the launcher: the copied files are committed.
 *
 *   bun run sync:core [--snapshot <id>]
 *
 * `THEATRON_CORE_DIR` overrides the checkout (default `../theatron`). `--snapshot` names the new
 * snapshot, updates `src/shared/core/snapshot.ts` and moves the fixtures to the matching folder.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { CORE_PROTOCOL_VERSION } from "launcher/shared/core/snapshot.ts";

const root = resolve(import.meta.dir, "..");
const coreDir = resolve(
  process.env.THEATRON_CORE_DIR ?? join(root, "..", "theatron"),
);
const fixturesRoot = join(root, "test", "fixtures", "core");
const snapshotFile = join(root, "src", "shared", "core", "snapshot.ts");

/** Upstream path (relative to the core checkout) to the file name inside the snapshot folder. */
const FIXTURES: Record<string, string> = {
  "packages/shared-types/src/__fixtures__/public-address-v1.json":
    "public-address-v1.json",
  "packages/fixtures/gateway/link-code-v1.json": "link-code-v1.json",
};

function snapshotArgument(): string | null {
  const index = process.argv.indexOf("--snapshot");
  if (index === -1) return null;
  const id = process.argv[index + 1];
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(id))
    throw new Error("--snapshot needs a date such as 2026-11-18.");
  return id;
}

async function digest(path: string): Promise<string | null> {
  return existsSync(path)
    ? createHash("sha256")
        .update(await readFile(path))
        .digest("hex")
    : null;
}

if (!existsSync(coreDir))
  throw new Error(
    `Theatron core checkout not found at ${coreDir}. Set THEATRON_CORE_DIR.`,
  );

const next = snapshotArgument() ?? CORE_PROTOCOL_VERSION;
const previousDir = join(fixturesRoot, CORE_PROTOCOL_VERSION);
const targetDir = join(fixturesRoot, next);

if (next !== CORE_PROTOCOL_VERSION) {
  if (existsSync(targetDir)) throw new Error(`${targetDir} already exists.`);
  if (existsSync(previousDir)) await rename(previousDir, targetDir);
  const source = await readFile(snapshotFile, "utf8");
  await writeFile(
    snapshotFile,
    source.replace(
      `CORE_PROTOCOL_VERSION = "${CORE_PROTOCOL_VERSION}"`,
      `CORE_PROTOCOL_VERSION = "${next}"`,
    ),
  );
  console.log(`snapshot ${CORE_PROTOCOL_VERSION} -> ${next}`);
}

let changed = 0;
for (const [upstream, name] of Object.entries(FIXTURES)) {
  const from = join(coreDir, upstream);
  const to = join(targetDir, name);
  if (!existsSync(from))
    throw new Error(`Missing in core checkout: ${upstream}`);
  const before = await digest(to);
  const after = await digest(from);
  if (before === after) {
    console.log(`unchanged  ${name}`);
    continue;
  }
  await mkdir(dirname(to), { recursive: true });
  await copyFile(from, to);
  changed++;
  console.log(`${before === null ? "added    " : "updated  "}  ${name}`);
}
console.log(
  changed === 0
    ? "Core fixtures already match."
    : `${String(changed)} fixture file(s) changed under ${targetDir}.`,
);
