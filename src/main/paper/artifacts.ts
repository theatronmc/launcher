import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { log } from "launcher/main/platform/logger.ts";
import { javaPlatform } from "launcher/main/platform/java-platform.ts";
import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  mkdir,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { extract, list } from "tar";
import extractZip from "extract-zip";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import launcherPackage from "launcher-package" with { type: "json" };

export interface Artifact {
  url: string;
  sha256: string;
  size: number;
}
export interface JavaArtifact extends Artifact {
  major: number;
  platform: "darwin" | "win32";
  architecture: "arm64" | "x64";
  archive: "tar.gz" | "zip";
}
export interface RuntimeArtifacts {
  java: JavaArtifact;
  paper: Artifact;
  plugin: Artifact;
}
export type DownloadProgress = (downloaded: number, total: number) => void;
const USER_AGENT = `TheatronLauncher/${launcherPackage.version} (https://theatronmc.com)`;
const MAX_DOWNLOAD = 512 * 1024 * 1024;
const MAX_UNPACKED = 2 * 1024 * 1024 * 1024;
/** A download fails only when no bytes arrive for this long, never on total duration. */
export const STALL_TIMEOUT_MS = 30_000;

/**
 * Syntax only: http or https is accepted. Every artifact is verified against
 * its SHA-256 and size before use, and those pins come over https (the compiled-in API origin,
 * Adoptium and PaperMC metadata), so the download's own transport does not carry integrity.
 */
function checkedUrl(value: string): URL {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.hash ||
    (url.protocol !== "https:" && url.protocol !== "http:")
  ) {
    throw new AuthoredError("Main.download.insecureUrl");
  }
  return url;
}
/**
 * A redirect may not leave https for http: the metadata the pins are read from is trusted because
 * it arrives over https. Within http, or to https, it may go anywhere; the bytes are digest-checked.
 */
export function checkedRedirect(current: URL, location: string): URL {
  const next = checkedUrl(new URL(location, current).href);
  if (current.protocol === "https:" && next.protocol !== "https:") {
    throw new AuthoredError("Main.download.redirectInsecure");
  }
  return next;
}
interface StallGuard {
  signal: AbortSignal;
  /** Re-arms the stall timer; call on every byte of progress. */
  progress(): void;
}
/**
 * Runs a transfer that is aborted after `stallTimeoutMs` without progress. A slow
 * but moving download (a 190 MB JDK on a 5 Mbit/s line) must finish, however long.
 */
async function withStallGuard<T>(
  signal: AbortSignal | undefined,
  stallTimeoutMs: number,
  run: (guard: StallGuard) => Promise<T>,
): Promise<T> {
  const stall = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const progress = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stall.abort();
    }, stallTimeoutMs);
  };
  progress();
  try {
    return await run({
      signal: signal ? AbortSignal.any([signal, stall.signal]) : stall.signal,
      progress,
    });
  } catch (error) {
    if (stall.signal.aborted && !signal?.aborted)
      throw new AuthoredError("Main.download.stalled", {
        seconds: Math.round(stallTimeoutMs / 1000),
      });
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
async function request(url: string, guard: StallGuard): Promise<Response> {
  let current = checkedUrl(url);
  for (let redirects = 0; redirects <= 5; redirects++) {
    const response = await fetch(current, {
      headers: { "User-Agent": USER_AGENT },
      redirect: "manual",
      signal: guard.signal,
    });
    guard.progress();
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const location = response.headers.get("location");
      if (!location)
        throw new AuthoredError("Main.download.redirectIncomplete");
      current = checkedRedirect(current, location);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AuthoredError("Main.download.unavailable", {
        status: response.status,
      });
    }
    return response;
  }
  throw new AuthoredError("Main.download.tooManyRedirects");
}
function artifact(value: Artifact): Artifact {
  checkedUrl(value.url);
  if (
    !/^[a-f0-9]{64}$/i.test(value.sha256) ||
    !Number.isSafeInteger(value.size) ||
    value.size < 1 ||
    value.size > MAX_DOWNLOAD
  ) {
    throw new AuthoredError("Main.download.invalidMetadata");
  }
  return Object.freeze({ ...value, sha256: value.sha256.toLowerCase() });
}
function metadata(url: string): Promise<unknown> {
  return withStallGuard(undefined, STALL_TIMEOUT_MS, async (guard) => {
    const response = await request(url, guard);
    const reader = response.body?.getReader();
    if (!reader) throw new AuthoredError("Main.download.missingMetadata");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        guard.progress();
        size += chunk.value.length;
        if (size > 1024 * 1024)
          throw new AuthoredError("Main.download.metadataTooLarge");
        chunks.push(chunk.value);
      }
      return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
    } finally {
      await reader.cancel();
    }
  });
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new AuthoredError("Main.download.invalidMetadata");
  return value as Record<string, unknown>;
}
function text(value: unknown): string {
  if (typeof value !== "string")
    throw new AuthoredError("Main.download.invalidMetadata");
  return value;
}
function number(value: unknown): number {
  if (typeof value !== "number")
    throw new AuthoredError("Main.download.invalidMetadata");
  return value;
}
/** Whether this launcher knows how to fetch the Java and Paper `target` needs. */
export function isRunnableTarget(
  target: Pick<
    PluginReleaseDownload,
    "requiredJavaVersion" | "minecraftVersion"
  >,
): boolean {
  return (
    Number.isSafeInteger(target.requiredJavaVersion) &&
    target.requiredJavaVersion >= 21 &&
    /^[a-zA-Z0-9.-]+$/.test(target.minecraftVersion)
  );
}
export async function resolveArtifacts(
  target: PluginReleaseDownload,
): Promise<RuntimeArtifacts> {
  const platform = javaPlatform();
  if (!isRunnableTarget(target)) {
    throw new AuthoredError("Main.download.unverifiedRuntime");
  }
  const { os, arch } = platform.adoptium;
  const pinned = target.paperBuild != null;
  const paperEndpoint = `https://fill.papermc.io/v3/projects/paper/versions/${encodeURIComponent(target.minecraftVersion)}/builds`;
  const [paperValue, javaValue] = await Promise.all([
    metadata(
      pinned ? `${paperEndpoint}/${String(target.paperBuild)}` : paperEndpoint,
    ),
    metadata(
      `https://api.adoptium.net/v3/assets/latest/${String(target.requiredJavaVersion)}/hotspot?architecture=${arch}&image_type=jdk&os=${os}&vendor=eclipse`,
    ),
  ]);
  // Migrated releases have no certified Paper pin. Resolve only a stable build for
  // their exact Minecraft version; the caller persists these bytes before installation.
  const paper = record(
    pinned
      ? paperValue
      : Array.isArray(paperValue)
        ? paperValue.find((value) => record(value).channel === "STABLE")
        : null,
  );
  const download = record(record(paper.downloads)["server:default"]);
  if (
    paper.channel !== "STABLE" ||
    (pinned &&
      (String(paper.id) !== String(target.paperBuild) ||
        record(download.checksums).sha256 !== target.paperServerSha256))
  ) {
    throw new AuthoredError("Main.download.paperMismatch");
  }
  if (!Array.isArray(javaValue) || javaValue.length !== 1)
    throw new AuthoredError("Main.download.javaUnavailable");
  const java = record(javaValue[0]);
  const binary = record(java.binary);
  if (
    binary.os !== os ||
    binary.architecture !== arch ||
    binary.image_type !== "jdk" ||
    record(java.version).major !== target.requiredJavaVersion
  )
    throw new AuthoredError("Main.download.javaIncompatible");
  const pkg = record(binary.package);
  const javaArtifact: JavaArtifact = {
    ...artifact({
      url: text(pkg.link),
      sha256: text(pkg.checksum),
      size: number(pkg.size),
    }),
    major: target.requiredJavaVersion,
    platform: platform.platform,
    architecture: platform.architecture,
    archive: platform.archive,
  };
  log.info("download", "Resolved runtime artifacts", {
    minecraft: target.minecraftVersion,
    paperBuild: String(paper.id),
    java: typeof java.release_name === "string" ? java.release_name : null,
  });
  return Object.freeze({
    java: Object.freeze(javaArtifact),
    paper: artifact({
      url: text(download.url),
      size: number(download.size),
      sha256: text(record(download.checksums).sha256),
    }),
    plugin: artifact({
      url: target.jarUrl,
      size: target.jarSize,
      sha256: target.jarSha256,
    }),
  });
}
async function matches(path: string, expected: Artifact): Promise<boolean> {
  try {
    if ((await stat(path)).size !== expected.size) return false;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path) as AsyncIterable<Buffer>)
      hash.update(chunk);
    return hash.digest("hex") === expected.sha256;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}
export async function downloadArtifact(
  input: Artifact,
  destination: string,
  signal?: AbortSignal,
  onProgress?: DownloadProgress,
  stallTimeoutMs = STALL_TIMEOUT_MS,
): Promise<void> {
  const expected = artifact(input);
  signal?.throwIfAborted();
  // Host and file name only: a presigned query string is a credential.
  const source = new URL(expected.url);
  const fileName = `${source.host}/${source.pathname.split("/").pop() ?? ""}`;
  if (await matches(destination, expected)) {
    log.info("download", "Already verified, skipped", { file: fileName });
    onProgress?.(expected.size, expected.size);
    return;
  }
  await mkdir(dirname(destination), { recursive: true });
  const part = `${destination}.${randomUUID()}.part`;
  const started = Date.now();
  log.info("download", "Started", {
    file: fileName,
    mb: (expected.size / 1024 ** 2).toFixed(1),
  });
  await withStallGuard(signal, stallTimeoutMs, async (guard) => {
    const response = await request(expected.url, guard);
    const reader = response.body?.getReader();
    if (!reader) throw new AuthoredError("Main.download.empty");
    let file;
    try {
      file = await open(part, "wx", 0o600);
      const hash = createHash("sha256");
      let received = 0;
      for (;;) {
        signal?.throwIfAborted();
        const chunk = await reader.read();
        if (chunk.done) break;
        guard.progress();
        received += chunk.value.length;
        if (received > expected.size)
          throw new AuthoredError("Main.download.tooLarge");
        hash.update(chunk.value);
        await file.writeFile(chunk.value);
        onProgress?.(received, expected.size);
      }
      if (received !== expected.size || hash.digest("hex") !== expected.sha256)
        throw new AuthoredError("Main.download.verifyFailed");
      await file.sync();
      await file.close();
      file = undefined;
      await rename(part, destination);
      const seconds = (Date.now() - started) / 1000;
      log.info("download", "Finished", {
        file: fileName,
        seconds: seconds.toFixed(1),
        mbPerSecond: (
          expected.size /
          1024 ** 2 /
          Math.max(seconds, 0.001)
        ).toFixed(2),
      });
    } finally {
      await reader.cancel().catch(() => undefined);
      await file?.close();
      await rm(part, { force: true });
    }
  });
}
function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return (
    rel !== ".." &&
    !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) &&
    !isAbsolute(rel)
  );
}
function archivePath(root: string, name: string): string {
  if (
    name.includes("\\") ||
    name.includes("\0") ||
    /^[a-z]:/i.test(name) ||
    isAbsolute(name) ||
    name.split("/").includes("..")
  ) {
    throw new AuthoredError("Main.download.unsafeArchivePath");
  }
  const path = resolve(root, name);
  if (!inside(root, path))
    throw new AuthoredError("Main.download.unsafeArchivePath");
  return path;
}
async function executable(root: string, java: JavaArtifact): Promise<string> {
  const entries = await readdir(root, { withFileTypes: true });
  const candidates = entries.filter((entry) => entry.isDirectory());
  if (candidates.length !== 1)
    throw new AuthoredError("Main.download.invalidJavaLayout");
  const home = join(
    root,
    candidates[0].name,
    ...(java.platform === "darwin" ? ["Contents", "Home"] : []),
  );
  const path = join(
    home,
    "bin",
    java.platform === "win32" ? "java.exe" : "java",
  );
  if (
    !inside(await realpath(root), await realpath(path)) ||
    !(await stat(path)).isFile()
  )
    throw new AuthoredError("Main.download.invalidJavaExecutable");
  const release = await readFile(join(home, "release"), "utf8");
  if (
    !new RegExp(`^JAVA_VERSION="${String(java.major)}(?:[.]|")`, "m").test(
      release,
    )
  )
    throw new AuthoredError("Main.download.invalidJavaVersion");
  return path;
}
/** The executable of a completed install at `root`, or null when none is there yet. */
type JavaInstall =
  | { state: "ready"; executable: string }
  | { state: "missing" }
  | { state: "invalid"; error: unknown };
/**
 * What is at `root`. The marker is written inside the extraction directory before the
 * atomic rename, so a directory without a matching marker and a working `java` is
 * damaged (antivirus quarantine, manual deletion), never an install still in progress.
 */
async function inspectJava(
  root: string,
  java: JavaArtifact,
): Promise<JavaInstall> {
  let marker: Record<string, unknown>;
  try {
    marker = JSON.parse(
      await readFile(join(root, ".theatron-java.json"), "utf8"),
    ) as Record<string, unknown>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT")
      return { state: "invalid", error };
    try {
      await stat(root);
    } catch (missing) {
      if ((missing as NodeJS.ErrnoException).code === "ENOENT")
        return { state: "missing" };
      return { state: "invalid", error: missing };
    }
    return { state: "invalid", error };
  }
  if (
    marker.sha256 !== java.sha256 ||
    marker.major !== java.major ||
    marker.platform !== java.platform ||
    marker.architecture !== java.architecture
  )
    return {
      state: "invalid",
      error: new Error("Runtime marker does not match the requested build"),
    };
  try {
    return { state: "ready", executable: await executable(root, java) };
  } catch (error) {
    return { state: "invalid", error };
  }
}
/**
 * Moves a damaged runtime aside instead of deleting it: on macOS a JVM keeps running
 * from the renamed files, on Windows files in use refuse the rename. Startup cleanup
 * removes the `.broken` copy once no server references it.
 */
async function quarantineJava(root: string, reason: unknown): Promise<void> {
  log.warn("java", "Shared runtime is damaged; moving it aside", {
    root,
    error: reason,
  });
  try {
    await rename(root, `${root}.${randomUUID()}.broken`);
  } catch (error) {
    log.error("java", "Could not move the damaged runtime aside", {
      root,
      error,
    });
    throw new AuthoredError("Main.download.javaDamagedInUse");
  }
}
/**
 * One launcher-managed JDK per exact build, shared by every local server. Keyed by
 * checksum so a newer Temurin build lands beside the old one instead of replacing a
 * runtime a live server may be executing. Kept short for Windows MAX_PATH.
 */
export function javaRuntimeDirectory(base: string, java: JavaArtifact): string {
  return join(
    base,
    `${String(java.major)}-${java.sha256.toLowerCase().slice(0, 16)}`,
  );
}
export async function installJava(
  java: JavaArtifact,
  destination: string,
  signal?: AbortSignal,
  onProgress?: DownloadProgress,
): Promise<string> {
  artifact(java);
  const platform = javaPlatform(java.platform, java.architecture);
  if (
    !Number.isSafeInteger(java.major) ||
    java.major < 21 ||
    java.archive !== platform.archive
  ) {
    throw new AuthoredError("Main.download.invalidJavaMetadata");
  }
  signal?.throwIfAborted();
  const root = resolve(destination);
  const found = await inspectJava(root, java);
  if (found.state === "ready") {
    log.info("java", "Reusing shared runtime", { major: java.major, root });
    return found.executable;
  }
  if (found.state === "invalid") await quarantineJava(root, found.error);
  log.info("java", "Installing runtime", {
    major: java.major,
    platform: java.platform,
    arch: java.architecture,
    root,
  });
  await mkdir(dirname(root), { recursive: true });
  const archive = `${root}.${java.archive}`;
  await downloadArtifact(java, archive, signal, onProgress);
  const temporary = `${root}.${randomUUID()}.extract`;
  await mkdir(temporary, { mode: 0o700 });
  let entries = 0;
  let size = 0;
  const check = (name: string, bytes: number) => {
    signal?.throwIfAborted();
    archivePath(temporary, name);
    entries++;
    size += bytes;
    if (entries > 100_000 || size > MAX_UNPACKED)
      throw new AuthoredError("Main.download.archiveTooLarge");
  };
  try {
    if (java.archive === "tar.gz") {
      // Validate every entry before extraction; tar additionally refuses extraction through symlinks.
      list({
        file: archive,
        strict: true,
        sync: true,
        onReadEntry: (entry) => {
          check(entry.path, entry.size);
          if (entry.type === "SymbolicLink" || entry.type === "Link") {
            if (!entry.linkpath)
              throw new AuthoredError("Main.download.invalidArchiveLink");
            const target =
              entry.type === "Link"
                ? resolve(temporary, entry.linkpath)
                : resolve(
                    dirname(archivePath(temporary, entry.path)),
                    entry.linkpath,
                  );
            if (!inside(temporary, target))
              throw new AuthoredError("Main.download.unsafeArchiveLink");
          } else if (
            ![
              "File",
              "Directory",
              "OldFile",
              "ExtendedHeader",
              "GlobalExtendedHeader",
            ].includes(entry.type)
          ) {
            throw new AuthoredError("Main.download.unsupportedArchiveType");
          }
        },
      });
      await extract({ file: archive, cwd: temporary, strict: true });
    } else {
      await extractZip(archive, {
        dir: temporary,
        onEntry: (entry) => {
          check(entry.fileName, entry.uncompressedSize);
          if (((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000)
            throw new AuthoredError("Main.download.unsupportedZipLink");
        },
      });
    }
    signal?.throwIfAborted();
    await executable(temporary, java);
    await writeFile(
      join(temporary, ".theatron-java.json"),
      JSON.stringify(java),
      { mode: 0o600 },
    );
    await rename(temporary, root);
    // Best effort: a concurrent install of the same runtime may still be reading it.
    await rm(archive, { force: true }).catch(() => undefined);
    log.info("java", "Runtime installed", { major: java.major, root });
    return await executable(root, java);
  } catch (error) {
    // Two servers installing the same shared runtime at once: the one that finished
    // first renamed its copy into place and deleted the archive this one was reading.
    const winner = await inspectJava(root, java);
    if (winner.state !== "ready") throw error;
    log.info("java", "Runtime installed concurrently; using that copy", {
      root,
    });
    return winner.executable;
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
