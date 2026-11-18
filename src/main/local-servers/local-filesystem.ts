import { lstat, opendir, realpath } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import type { LocalDirectoryView } from "launcher/shared/local-servers.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";

export interface LocalFileOpener {
  openPath(path: string): Promise<string>;
  showItemInFolder(path: string): void;
}
const TEXT = new Set([
  ".yml",
  ".yaml",
  ".json",
  ".properties",
  ".txt",
  ".log",
  ".toml",
  ".conf",
  ".cfg",
  ".ini",
  ".md",
  ".csv",
]);
/** Rotated logs (`console.log.1`) are still text. */
const isText = (path: string) =>
  TEXT.has(extname(path.replace(/\.\d+$/, "")).toLowerCase());
const HIDDEN =
  /^(launcher\.json|enrollment\.enc|installation\.json|pending-installation\.json|pending-enrollment\.json|pending-unlink\.json)(\.|$)/i;
const denied = () => new AuthoredError("Main.files.notAvailable");
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 32 || code === 127) return true;
  }
  return false;
}

export function validLocalPath(path: unknown): path is string {
  return (
    typeof path === "string" &&
    path.length <= 4096 &&
    path.split("/").length <= 64 &&
    (path === "" ||
      path
        .split("/")
        .every(
          (part) =>
            part.length > 0 &&
            part !== "." &&
            part !== ".." &&
            !/[\\:]/.test(part) &&
            !hasControlCharacter(part) &&
            !/[. ]$/.test(part),
        ))
  );
}
function visible(path: string) {
  return path
    .split("/")
    .every(
      (part) =>
        !part.startsWith(".") &&
        !HIDDEN.test(part) &&
        !/\.(pem|key|enc|p12|pfx|jks)(\.|$)/i.test(part),
    );
}
/** Lazy metadata only. All links are excluded, including links inside the runtime. */
export class LocalFilesystem {
  constructor(
    private readonly root: string,
    private readonly opener?: LocalFileOpener,
  ) {}
  private async resolve(path: string) {
    if (!validLocalPath(path) || (path && !visible(path))) throw denied();
    // Recheck each ancestor: canonical containment alone would permit a link into another runtime.
    const root = await realpath(this.root);
    if ((await lstat(this.root)).isSymbolicLink()) throw denied();
    let target = this.root;
    for (const part of path ? path.split("/") : []) {
      target = join(target, part);
      if ((await lstat(target)).isSymbolicLink()) throw denied();
    }
    const canonical = await realpath(target);
    const rel = relative(root, canonical);
    if (rel === ".." || rel.startsWith(`..${sep}`) || rel.startsWith(sep))
      throw denied();
    const stat = await lstat(target);
    if (
      stat.isSymbolicLink() ||
      (!stat.isDirectory() && !stat.isFile()) ||
      (stat.isFile() && stat.nlink > 1)
    )
      throw denied();
    return { target: canonical, stat };
  }
  async list(runtimeId: string, path: string): Promise<LocalDirectoryView> {
    try {
      const { target, stat } = await this.resolve(path);
      if (!stat.isDirectory()) throw denied();
      const entries: LocalDirectoryView["entries"] = [];
      let scanned = 0;
      let truncated = false;
      const directory = await opendir(target);
      for await (const entry of directory) {
        if (++scanned > 1000) {
          truncated = true;
          break;
        }
        const child = path ? `${path}/${entry.name}` : entry.name;
        if (!visible(child) || !validLocalPath(child) || entry.isSymbolicLink())
          continue;
        try {
          const { stat: childStat } = await this.resolve(child);
          entries.push({
            name: entry.name,
            path: child,
            kind: childStat.isDirectory() ? "directory" : "file",
            size: childStat.isDirectory() ? null : childStat.size,
            modifiedAt: childStat.mtime.toISOString(),
            action: childStat.isDirectory()
              ? null
              : isText(child) && !(childStat.mode & 0o111)
                ? "open"
                : "reveal",
          });
        } catch {
          /* Disappeared, inaccessible or protected entries are not exposed. */
        }
      }
      await this.resolve(path);
      entries.sort(
        (a, b) =>
          Number(b.kind === "directory") - Number(a.kind === "directory") ||
          a.name.localeCompare(b.name),
      );
      return { runtimeId, path, entries, truncated };
    } catch {
      throw denied();
    }
  }
  async open(path: string, reveal = false) {
    try {
      const { target, stat } = await this.resolve(path);
      if (!this.opener) throw denied();
      if (!reveal && stat.isDirectory()) throw denied();
      if (stat.isDirectory()) {
        if (await this.opener.openPath(target)) throw denied();
      } else if (reveal || !isText(path) || stat.mode & 0o111)
        this.opener.showItemInFolder(target);
      else if (await this.opener.openPath(target)) throw denied();
    } catch {
      throw denied();
    }
  }
}
