import { afterEach, expect, test } from "bun:test";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  rename,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalFilesystem } from "launcher/main/local-servers/local-filesystem.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";
const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
async function fixture() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "launcher-filesystem-")),
  );
  roots.push(base);
  const root = join(base, "server");
  await mkdir(root);
  const opened: string[] = [],
    revealed: string[] = [];
  return {
    base,
    root,
    opened,
    revealed,
    fs: new LocalFilesystem(root, {
      openPath: (path) => {
        opened.push(path);
        return Promise.resolve("");
      },
      showItemInFolder: (path) => {
        revealed.push(path);
      },
    }),
  };
}
test("lazy directory listing hides private state and refuses direct protected paths", async () => {
  const { root, fs } = await fixture();
  await mkdir(join(root, "world"));
  for (const name of [
    "server.properties",
    "launcher.json",
    "launcher.json.tmp",
    "enrollment.enc",
    "installation.json",
    "pending-installation.json",
    "pending-enrollment.json",
    "pending-unlink.json",
    "proof.key",
    ".env",
  ])
    await writeFile(join(root, name), "secret");
  expect(
    (await fs.list("runtime", "")).entries.map((entry) => entry.name),
  ).toEqual(["world", "server.properties"]);
  for (const path of [
    "launcher.json",
    "installation.json",
    "pending-enrollment.json",
    "proof.key",
    ".env",
  ])
    expect(await rejection(fs.open(path))).toContain(
      "File or folder not available.",
    );
  expect((await fs.list("runtime", "world")).entries).toEqual([]);
  expect(await rejection(fs.list("runtime", "missing"))).toContain(
    "File or folder not available.",
  );
});
test("traversal, aliases, symlinks and hard links never reach opener", async () => {
  const { root, base, fs, opened, revealed } = await fixture();
  await writeFile(join(base, "secret.txt"), "secret");
  await symlink(base, join(root, "outside"), "dir");
  await link(join(base, "secret.txt"), join(root, "alias.txt"));
  await mkdir(join(root, "folder"));
  await symlink(join(root, "folder"), join(root, "inside"), "dir");
  for (const path of [
    "../secret.txt",
    "/etc/passwd",
    "C:/secret.txt",
    "folder/../secret.txt",
    "folder\\secret.txt",
    "outside/secret.txt",
    "inside",
    "alias.txt",
    "secret.txt:stream",
    "folder/.",
  ])
    await rejection(fs.open(path, true));
  expect(
    (await fs.list("runtime", "")).entries.map((entry) => entry.name),
  ).toEqual(["folder"]);
  // A formerly visible folder replaced between requests must be checked again.
  await rm(join(root, "folder"), { recursive: true });
  await symlink(base, join(root, "folder"), "dir");
  await rejection(fs.list("runtime", "folder"));
  await rename(root, join(base, "old"));
  await symlink(join(base, "old"), root, "dir");
  await rejection(fs.list("runtime", ""));
  expect(opened).toEqual([]);
  expect(revealed).toEqual([]);
});
test("text opens externally, binaries and scripts reveal; explicit folder reveal is allowed", async () => {
  const { root, fs, opened, revealed } = await fixture();
  for (const name of [
    "server.properties",
    "plugin.jar",
    "start.sh",
    "executable.txt",
  ])
    await writeFile(join(root, name), "test");
  await chmod(join(root, "executable.txt"), 0o700);
  for (const path of [
    "server.properties",
    "plugin.jar",
    "start.sh",
    "executable.txt",
  ])
    await fs.open(path);
  await fs.open("", true);
  expect(opened).toEqual([join(root, "server.properties"), root]);
  expect(revealed).toEqual([
    join(root, "plugin.jar"),
    join(root, "start.sh"),
    join(root, "executable.txt"),
  ]);
});
test("large folders have bounded enumeration and malformed IPC rejected", async () => {
  const { root, fs } = await fixture();
  await Promise.all(
    Array.from({ length: 1002 }, (_, index) =>
      writeFile(join(root, `${String(index)}.txt`), ""),
    ),
  );
  const view = await fs.list("runtime", "");
  expect(view.entries).toHaveLength(1000);
  expect(view.truncated).toBe(true);
  const runtimeId = crypto.randomUUID();
  expect(
    parseCommand({ kind: "listLocalDirectory", runtimeId, path: "" }).kind,
  ).toBe("listLocalDirectory");
  for (const value of [
    { path: "../secret" },
    { path: "/tmp" },
    { path: "", absolutePath: "/tmp" },
    { path: "", runtimeId: "foreign" },
  ])
    expect(() =>
      parseCommand({ kind: "listLocalDirectory", runtimeId, ...value }),
    ).toThrow();
});

test("a server's launcher-logs folder is visible, opens as a folder, and its rotated captures open as text", async () => {
  const { root, fs, opened } = await fixture();
  await mkdir(join(root, "launcher-logs"));
  await writeFile(join(root, "launcher-logs", "console.log"), "output");
  await writeFile(join(root, "launcher-logs", "console.log.1"), "rotated");
  expect(
    (await fs.list("runtime", "")).entries.map((entry) => entry.name),
  ).toEqual(["launcher-logs"]);
  expect(
    (await fs.list("runtime", "launcher-logs")).entries.map((e) => [
      e.name,
      e.action,
    ]),
  ).toEqual([
    ["console.log", "open"],
    ["console.log.1", "open"],
  ]);
  // The sidebar's "Log" is a reveal of this folder: the OS opens the folder itself.
  await fs.open("launcher-logs", true);
  expect(opened).toEqual([join(root, "launcher-logs")]);
});
