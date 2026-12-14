import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { log } from "launcher/main/platform/logger.ts";
import { exists } from "launcher/main/local-servers/local-journal.ts";

/**
 * Removes shared JDKs under `javaRoot` that are not in `keep` (superseded Temurin builds,
 * interrupted extractions). `keep` is the set of paths some server still references.
 */
export async function removeUnusedJavaRuntimes(
  javaRoot: string,
  keep: ReadonlySet<string>,
) {
  let entries: string[];
  try {
    entries = await readdir(javaRoot);
  } catch {
    // No shared runtimes yet.
    return;
  }
  for (const name of entries) {
    const path = join(javaRoot, name);
    if (keep.has(path)) continue;
    await rm(path, { recursive: true, force: true }).then(
      () => {
        log.info("java", "Removed unused runtime", { name });
      },
      (error: unknown) => {
        log.warn("java", "Could not remove unused runtime", { name, error });
      },
    );
  }
}

/**
 * Per-server runtimes predate the shared one. Reclaim them only when no supervisor owns this
 * directory: a JVM left by an earlier launcher session still runs from there.
 */
export async function removePerServerJava(
  directory: string,
  runtimeId: string,
) {
  if (await exists(join(directory, "paper-owner.json"))) return;
  for (const legacy of ["java", "java.zip"])
    await rm(join(directory, legacy), { recursive: true, force: true }).catch(
      (error: unknown) => {
        log.warn("java", "Could not remove per-server runtime", {
          runtime: runtimeId,
          legacy,
          error,
        });
      },
    );
}
