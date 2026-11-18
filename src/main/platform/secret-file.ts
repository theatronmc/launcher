import { readFile, writeFile, mkdir, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { safeStorage } from "electron";
import { log } from "launcher/main/platform/logger.ts";

function unavailable(): Error {
  // Without the OS keychain (macOS) or DPAPI (Windows) the session cannot be kept.
  log.error("secrets", "OS secure storage unavailable", {
    platform: process.platform,
  });
  return new Error("Secure storage unavailable");
}
export interface SecretFile {
  read(): Promise<string | null>;
  write(value: string): Promise<void>;
  clear(): Promise<void>;
}
/** OS encryption for narrowly owned credential files; callers never supply renderer paths. */
export function secretFile(file: string): SecretFile {
  return {
    async read() {
      let bytes: Buffer;
      try {
        bytes = await readFile(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw unavailable();
      return (await safeStorage.decryptStringAsync(bytes)).result;
    },
    async write(value) {
      if (!(await safeStorage.isAsyncEncryptionAvailable()))
        throw unavailable();
      await mkdir(dirname(file), { recursive: true, mode: 0o700 });
      await writeFile(
        `${file}.tmp`,
        await safeStorage.encryptStringAsync(value),
        { mode: 0o600 },
      );
      await rename(`${file}.tmp`, file);
    },
    async clear() {
      await rm(file, { force: true });
      await rm(`${file}.tmp`, { force: true });
    },
  };
}
