import { expect, test } from "bun:test";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalFilesystem } from "launcher/main/local-servers/local-filesystem.ts";

test("reveals executable text on Unix", async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "launcher-posix-")));
  try {
    const file = join(root, "executable.txt");
    await writeFile(file, "test", { mode: 0o700 });
    const revealed: string[] = [];
    const fs = new LocalFilesystem(root, {
      openPath: () => {
        throw new Error("Unexpected external launch");
      },
      showItemInFolder: (path) => revealed.push(path),
    });
    await fs.open("executable.txt");
    expect(revealed).toEqual([file]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
