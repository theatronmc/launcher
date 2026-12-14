import { statfs } from "node:fs/promises";

const MIB = 1024 * 1024;

/** Free space available to this user on the volume holding `path`. */
export async function freeDiskMb(path: string): Promise<number> {
  const disk = await statfs(path);
  return Math.round((disk.bavail * disk.bsize) / MIB);
}
