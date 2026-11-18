import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { freeDiskMb } from "launcher/main/platform/disk-space.ts";
import { javaPlatform } from "launcher/main/platform/java-platform.ts";
import { log } from "launcher/main/platform/logger.ts";

const MIB = 1024 * 1024;

/**
 * Checks this machine can host a server of `ramMb`. `reservedMb` is the RAM already promised to
 * other servers.
 */
export async function preflight(
  root: string,
  ramMb: number,
  reservedMb: number,
  runtimeId?: string,
) {
  javaPlatform();
  if (
    !Number.isInteger(ramMb) ||
    ramMb < 1024 ||
    ramMb % 256 !== 0 ||
    ramMb * MIB > totalmem() - 2 * 1024 * MIB
  )
    throw new AuthoredError("Main.local.invalidRam");
  // OS free memory excludes reclaimable caches (especially on macOS). Budget owned
  // JVM heaps against physical RAM; Java still reports actual allocation failure.
  if ((ramMb + reservedMb) * MIB > totalmem() - 2 * 1024 * MIB)
    throw new AuthoredError("Main.local.ramAssigned");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const freeMb = await freeDiskMb(root);
  log.info("local", "Preflight", {
    runtime: runtimeId,
    ramMb,
    reservedMb,
    totalRamMb: Math.round(totalmem() / MIB),
    freeDiskMb: freeMb,
  });
  if (freeMb < 4 * 1024) throw new AuthoredError("Main.local.needDisk");
  const probe = join(root, `.write-${randomUUID()}`);
  await writeFile(probe, "", { flag: "wx", mode: 0o600 });
  await rm(probe);
}
