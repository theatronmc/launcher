import { afterEach, describe, expect, test } from "bun:test";
import { javaPlatform } from "launcher/main/platform/java-platform.ts";
import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import {
  cp,
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { create } from "tar";
import { zipSync, strToU8 } from "fflate";
import {
  checkedRedirect,
  downloadArtifact,
  installJava,
  javaRuntimeDirectory,
  type JavaArtifact,
} from "launcher/main/paper/artifacts.ts";
const roots: string[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    server.close();
  }
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
async function root() {
  const path = await mkdtemp(join(tmpdir(), "theatron-artifacts-"));
  roots.push(path);
  return path;
}
async function serve(
  bytes: Uint8Array,
  behavior?: "interrupt" | "redirect" | "trickle" | "stall",
) {
  let hits = 0;
  const server = createServer((req, res) => {
    hits++;
    req.on("error", () => undefined);
    res.on("error", () => undefined);
    if (behavior === "redirect") {
      res.writeHead(302, { location: "ftp://example.com/unsafe" });
      res.end();
      return;
    }
    res.writeHead(200, { "Content-Length": bytes.length });
    if (behavior === "interrupt") {
      res.end(bytes.subarray(0, 3));
      return;
    }
    if (behavior === "stall") {
      // Headers and a first byte, then silence with the socket held open.
      res.write(bytes.subarray(0, 1));
      return;
    }
    if (behavior === "trickle") {
      let sent = 0;
      const timer = setInterval(() => {
        res.write(bytes.subarray(sent, sent + 1));
        if (++sent >= bytes.length) {
          clearInterval(timer);
          res.end();
        }
      }, 40);
      res.on("close", () => {
        clearInterval(timer);
      });
      return;
    }
    res.end(bytes);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Missing address");
  return {
    url: `http://127.0.0.1:${String(address.port)}/archive`,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    size: bytes.length,
    hits: () => hits,
  };
}
/** A minimal macOS-layout JDK archive served over real HTTP. */
async function macJdk(directory: string): Promise<JavaArtifact> {
  const source = join(directory, "jdk-source");
  const home = join(source, "jdk-21", "Contents", "Home");
  await mkdir(join(home, "bin"), { recursive: true });
  await writeFile(join(home, "bin", "java"), "#!/bin/sh\nexit 0\n", {
    mode: 0o755,
  });
  await writeFile(join(home, "release"), 'JAVA_VERSION="21.0.1"\n');
  const file = join(directory, "jdk.tar.gz");
  await create({ file, cwd: source, gzip: true }, ["jdk-21"]);
  return {
    ...(await serve(await readFile(file))),
    major: 21,
    platform: "darwin",
    architecture: "arm64",
    archive: "tar.gz",
  };
}
async function marker(runtime: string): Promise<{ architecture?: string }> {
  return JSON.parse(
    await readFile(join(runtime, ".theatron-java.json"), "utf8"),
  ) as { architecture?: string };
}

/** The message a promise rejects with; fails the test when it resolves instead. */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Expected the promise to reject");
}

describe("launcher verified artifacts through real HTTP and filesystem", () => {
  test("downloads atomically, skips verified cache, repairs changed bytes", async () => {
    const directory = await root();
    const destination = join(directory, "runtime.jar");
    const artifact = await serve(Buffer.from("verified runtime"));
    await downloadArtifact(artifact, destination);
    expect(await readFile(destination, "utf8")).toBe("verified runtime");
    await downloadArtifact(artifact, destination);
    expect(artifact.hits()).toBe(1);
    await writeFile(destination, "corrupt");
    await downloadArtifact(artifact, destination);
    expect(artifact.hits()).toBe(2);
    expect(await readdir(directory)).toEqual(["runtime.jar"]);
  });
  test("hash mismatch and interrupted response preserve previous file and remove partials", async () => {
    const directory = await root();
    const destination = join(directory, "runtime.jar");
    await writeFile(destination, "previous");
    const artifact = await serve(Buffer.from("runtime"));
    expect(
      await rejection(
        downloadArtifact({ ...artifact, sha256: "a".repeat(64) }, destination),
      ),
    ).toContain("does not match its published checksum");
    const broken = await serve(Buffer.from("runtime"), "interrupt");
    await rejection(
      downloadArtifact(broken, destination, AbortSignal.timeout(200)),
    );
    expect(await readFile(destination, "utf8")).toBe("previous");
    expect(await readdir(directory)).toEqual(["runtime.jar"]);
  });
  test("a slow download that keeps moving outlives the stall timeout", async () => {
    const destination = join(await root(), "runtime.jar");
    // 16 bytes at 40 ms each: ~640 ms total, far past the 150 ms stall window.
    const artifact = await serve(Buffer.from("slow but moving!"), "trickle");
    await downloadArtifact(artifact, destination, undefined, undefined, 150);
    expect(await readFile(destination, "utf8")).toBe("slow but moving!");
  });
  test("a stalled download fails with a stall message and leaves no partials", async () => {
    const directory = await root();
    const destination = join(directory, "runtime.jar");
    const artifact = await serve(Buffer.from("never finishes"), "stall");
    expect(
      await rejection(
        downloadArtifact(artifact, destination, undefined, undefined, 150),
      ),
    ).toContain("Download stalled");
    expect(await readdir(directory)).toEqual([]);
  });
  test("rejects a redirect to another scheme or from https to http, and an aborted download", async () => {
    const artifact = await serve(Buffer.from("runtime"), "redirect");
    const destination = join(await root(), "java.zip");
    expect(await rejection(downloadArtifact(artifact, destination))).toContain(
      "Unsupported download address",
    );
    expect(() =>
      checkedRedirect(
        new URL("https://api.adoptium.net/a"),
        "http://mirror.example/a",
      ),
    ).toThrow("Download redirect from https to http refused");
    // http or https is the operator's choice (Q20): an http download may move anywhere, and to https.
    expect(
      checkedRedirect(
        new URL("http://storage.example/a"),
        "http://other.example:9000/b",
      ).href,
    ).toBe("http://other.example:9000/b");
    expect(
      checkedRedirect(
        new URL("http://storage.example/a"),
        "https://cdn.example/b",
      ).href,
    ).toBe("https://cdn.example/b");
    const abort = new AbortController();
    abort.abort();
    await rejection(downloadArtifact(artifact, destination, abort.signal));
  });
  test.each(["arm64", "x64"] as const)(
    "extracts private macOS %s Java layout and reuses completed installation",
    async (architecture) => {
      const directory = await root();
      const source = join(directory, "source");
      const home = join(source, "jdk-21", "Contents", "Home");
      await mkdir(join(home, "bin"), { recursive: true });
      await writeFile(join(home, "bin", "java"), "#!/bin/sh\nexit 0\n", {
        mode: 0o755,
      });
      await writeFile(join(home, "release"), 'JAVA_VERSION="21.0.1"\n');
      const file = join(directory, "jdk.tar.gz");
      await create({ file, cwd: source, gzip: true }, ["jdk-21"]);
      const artifact: JavaArtifact = {
        ...(await serve(await readFile(file))),
        major: 21,
        platform: "darwin",
        architecture,
        archive: "tar.gz",
      };
      const destination = join(directory, "installed");
      const executable = await installJava(artifact, destination);
      expect(executable).toBe(
        join(destination, "jdk-21/Contents/Home/bin/java"),
      );
      expect(await installJava(artifact, destination)).toBe(executable);
      expect((await marker(destination)).architecture).toBe(architecture);
      // A runtime whose marker names another build is never reused: it is moved
      // aside (never deleted under a live JVM) and the requested build installed.
      const other = architecture === "x64" ? "arm64" : "x64";
      expect(
        await installJava({ ...artifact, architecture: other }, destination),
      ).toBe(executable);
      expect((await marker(destination)).architecture).toBe(other);
      expect(
        (await readdir(directory)).filter((name) => name.endsWith(".broken")),
      ).toHaveLength(1);
      expect(
        await rejection(
          installJava(
            { ...artifact, archive: "zip" },
            join(directory, "wrong-format"),
          ),
        ),
      ).toContain("Invalid Java runtime metadata");
    },
  );
  test("concurrent installs of one shared runtime converge and drop the archive", async () => {
    const directory = await root();
    const source = join(directory, "source");
    const home = join(source, "jdk-21", "Contents", "Home");
    await mkdir(join(home, "bin"), { recursive: true });
    await writeFile(join(home, "bin", "java"), "#!/bin/sh\nexit 0\n", {
      mode: 0o755,
    });
    await writeFile(join(home, "release"), 'JAVA_VERSION="21.0.1"\n');
    const file = join(directory, "jdk.tar.gz");
    await create({ file, cwd: source, gzip: true }, ["jdk-21"]);
    const artifact: JavaArtifact = {
      ...(await serve(await readFile(file))),
      major: 21,
      platform: "darwin",
      architecture: "arm64",
      archive: "tar.gz",
    };
    const shared = join(directory, "java");
    const destination = javaRuntimeDirectory(shared, artifact);
    const [first, second] = await Promise.all([
      installJava(artifact, destination),
      installJava(artifact, destination),
    ]);
    expect(first).toBe(second);
    expect(await readdir(shared)).toEqual([basename(destination)]);
    // A newer build of the same major gets its own directory, never the live one.
    expect(
      javaRuntimeDirectory(shared, { ...artifact, sha256: "b".repeat(64) }),
    ).not.toBe(destination);
  });
  test("a damaged shared runtime is moved aside and reinstalled", async () => {
    const directory = await root();
    const artifact = await macJdk(directory);
    const destination = join(directory, "java", "21-shared");
    const executable = await installJava(artifact, destination);
    // Antivirus quarantine or a manual cleanup removed the binary.
    await rm(executable);
    expect(await installJava(artifact, destination)).toBe(executable);
    expect(await readFile(executable, "utf8")).toContain("exit 0");
    const siblings = await readdir(join(directory, "java"));
    expect(siblings.filter((name) => name.endsWith(".broken"))).toHaveLength(1);
  });
  test("an install whose extraction fails uses a copy another install just finished", async () => {
    const directory = await root();
    const winner = await macJdk(directory);
    const winnerRoot = join(directory, "winner");
    await installJava(winner, winnerRoot);
    // The loser downloads bytes that cannot be extracted, like an archive the winner
    // deleted mid-read; its server answers only once the winner's copy is in place.
    const corrupt = Buffer.from("not a tarball");
    let requested!: () => void;
    const arrived = new Promise<void>((resolve) => (requested = resolve));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const server = createServer((_req, res) => {
      requested();
      void gate.then(() => {
        res.writeHead(200, { "Content-Length": corrupt.length });
        res.end(corrupt);
      });
    });
    servers.push(server);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address() as { port: number };
    const loser: JavaArtifact = {
      ...winner,
      url: `http://127.0.0.1:${String(address.port)}/jdk.tar.gz`,
      sha256: createHash("sha256").update(corrupt).digest("hex"),
      size: corrupt.length,
    };
    const shared = join(directory, "shared");
    const install = installJava(loser, shared);
    await arrived;
    await cp(winnerRoot, shared, { recursive: true });
    await writeFile(
      join(shared, ".theatron-java.json"),
      JSON.stringify({ ...loser, sha256: loser.sha256.toLowerCase() }),
    );
    release();
    expect(await install).toBe(join(shared, "jdk-21/Contents/Home/bin/java"));
  });
  test("rejects an escaping tar symlink before extraction", async () => {
    const directory = await root();
    const source = join(directory, "source");
    await mkdir(source);
    await symlink("../../outside", join(source, "escape"));
    const file = join(directory, "escape.tar.gz");
    await create({ file, cwd: source, gzip: true }, ["escape"]);
    const artifact: JavaArtifact = {
      ...(await serve(await readFile(file))),
      major: 21,
      platform: "darwin",
      architecture: "arm64",
      archive: "tar.gz",
    };
    expect(
      await rejection(installJava(artifact, join(directory, "java"))),
    ).toContain("Unsafe archive link");
    expect(await readdir(directory)).not.toContain("java");
  });
  test("extracts Windows ZIP and rejects traversal before publishing runtime", async () => {
    const directory = await root();
    const bytes = zipSync({
      "jdk-21/bin/java.exe": strToU8("executable"),
      "jdk-21/release": strToU8('JAVA_VERSION="21.0.1"\n'),
    });
    const artifact: JavaArtifact = {
      ...(await serve(bytes)),
      major: 21,
      platform: "win32",
      architecture: "x64",
      archive: "zip",
    };
    expect(await installJava(artifact, join(directory, "java"))).toBe(
      join(directory, "java/jdk-21/bin/java.exe"),
    );
    const bad = zipSync({ "../escaped": strToU8("bad") });
    await rejection(
      installJava(
        { ...artifact, ...(await serve(bad)) },
        join(directory, "bad"),
      ),
    );
    expect(await readdir(directory)).not.toContain("escaped");
    expect(await readdir(directory)).not.toContain("bad");
  });
});

describe("launcher Java platform support", () => {
  test.each([
    {
      platform: "darwin",
      architecture: "arm64",
      archive: "tar.gz",
      adoptium: { os: "mac", arch: "aarch64" },
    },
    {
      platform: "darwin",
      architecture: "x64",
      archive: "tar.gz",
      adoptium: { os: "mac", arch: "x64" },
    },
    {
      platform: "win32",
      architecture: "x64",
      archive: "zip",
      adoptium: { os: "windows", arch: "x64" },
    },
  ] satisfies ReturnType<typeof javaPlatform>[])(
    "maps native Adoptium runtime: %j",
    (expected) => {
      expect(javaPlatform(expected.platform, expected.architecture)).toEqual(
        expected,
      );
    },
  );
  test.each([
    ["linux", "x64"],
    ["win32", "arm64"],
    ["darwin", "ia32"],
  ])(
    "rejects unsupported %s/%s before download or admission",
    (platform, architecture) => {
      expect(() => javaPlatform(platform, architecture)).toThrow(
        "are supported",
      );
    },
  );
});
