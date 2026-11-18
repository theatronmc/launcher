import { afterEach, expect, test } from "bun:test";
import {
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { homedir } from "node:os";
import { spawn } from "node:child_process";
import {
  FileLog,
  closeServerLog,
  describeError,
  errorCode,
  log,
  redact,
  setLogSink,
  setServerLogOpener,
  withServerLog,
  type LogSink,
} from "launcher/main/platform/logger.ts";

const roots: string[] = [];
const scopedRuntimes: string[] = [];
afterEach(async () => {
  for (const runtimeId of scopedRuntimes.splice(0)) closeServerLog(runtimeId);
  setLogSink(null);
  setServerLogOpener(null);
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});
async function directory() {
  const path = await mkdtemp(join(tmpdir(), "theatron-logs-"));
  roots.push(path);
  return path;
}
const at = (iso: string) => () => new Date(iso);

test("each start archives the previous session as a numbered gzip of its day", async () => {
  const dir = await directory();
  const first = FileLog.open(dir, { clock: at("2026-09-17T10:00:00") });
  first.write("INFO", "launcher", "first session");
  first.close();
  await utimes(
    join(dir, "latest.log"),
    new Date("2026-09-17T10:00:00"),
    new Date("2026-09-17T10:00:00"),
  );
  FileLog.open(dir, { clock: at("2026-09-18T09:00:00") }).close();
  await writeFile(join(dir, "latest.log"), "second session\n");
  await utimes(
    join(dir, "latest.log"),
    new Date("2026-09-17T12:00:00"),
    new Date("2026-09-17T12:00:00"),
  );
  const third = FileLog.open(dir, { clock: at("2026-09-18T09:00:00") });
  third.close();
  expect((await readdir(dir)).sort()).toEqual([
    "2026-09-17-1.log.gz",
    "2026-09-17-2.log.gz",
    "latest.log",
  ]);
  expect(
    gunzipSync(await readFile(join(dir, "2026-09-17-1.log.gz"))).toString(),
  ).toContain("[INFO] [launcher] first session");
  expect(
    gunzipSync(await readFile(join(dir, "2026-09-17-2.log.gz"))).toString(),
  ).toBe("second session\n");
});

test("archives past the retention window are deleted, recent ones and foreign files kept", async () => {
  const dir = await directory();
  for (const name of [
    "2026-09-01-1.log.gz",
    "2026-09-04-1.log.gz",
    "2026-09-05-1.log.gz",
    "notes.txt",
  ])
    await writeFile(join(dir, name), "");
  FileLog.open(dir, {
    clock: at("2026-09-18T12:00:00"),
    retentionDays: 14,
  }).close();
  expect((await readdir(dir)).sort()).toEqual([
    "2026-09-04-1.log.gz",
    "2026-09-05-1.log.gz",
    "latest.log",
    "notes.txt",
  ]);
});

test("lines carry level, scope, fields and the full error cause chain", async () => {
  const dir = await directory();
  const log = FileLog.open(dir, { clock: at("2026-09-18T14:02:11.123") });
  const cause = Object.assign(
    new Error("operation not permitted, rename 'a' -> 'b'"),
    {
      code: "EPERM",
      syscall: "rename",
    },
  );
  log.write("ERROR", "local", "Java install failed", {
    runtime: "3f2a",
    phase: "downloading",
    error: new Error("wrapper", { cause }),
  });
  log.close();
  const text = await readFile(join(dir, "latest.log"), "utf8");
  expect(text).toStartWith(
    "[2026-09-18 14:02:11.123] [ERROR] [local] Java install failed runtime=3f2a phase=downloading\n",
  );
  expect(text).toContain(
    "caused by Error: operation not permitted, rename 'a' -> 'b' (code=EPERM syscall=rename)",
  );
});

test("secrets and personal data never reach the file", () => {
  const jwt = "eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl";
  const opaque = "a".repeat(32) + "B".repeat(32);
  const line = redact(
    `Authorization: Bearer ${jwt} {"refreshToken":"${opaque}"} token=abc123 ` +
      `http://127.0.0.1:5000/oauth/callback?code=xyz&state=s1 desktop_code_challenge=ch mario.rossi@example.com`,
  );
  for (const secret of [
    jwt,
    opaque,
    "abc123",
    "code=xyz",
    "state=s1",
    "=ch ",
    "mario.rossi",
  ])
    expect(line).not.toContain(secret);
  // Diagnostic facts survive redaction.
  expect(
    redact(
      "code=EPERM runtime=3f2a1b2c-0000-4000-8000-000000000000 path=/opt/theatron/java/21-0123456789abcdef",
    ),
  ).toBe(
    "code=EPERM runtime=3f2a1b2c-0000-4000-8000-000000000000 path=/opt/theatron/java/21-0123456789abcdef",
  );
});

test("non-Error throwables are still described", () => {
  expect(describeError("boom")).toEqual(["thrown: boom"]);
});

test("the OS account name never reaches the file", () => {
  const home = homedir();
  expect(redact(`java=${join(home, "Library", "jdk", "bin", "java")}`)).toBe(
    `java=${join("~", "Library", "jdk", "bin", "java")}`,
  );
  expect(
    redact(
      "EPERM rename 'C:\\Users\\Mario\\AppData\\x' /home/luigi/.config /Users/anna/x",
    ),
  ).toBe(
    "EPERM rename 'C:\\Users\\<user>\\AppData\\x' /home/<user>/.config /Users/<user>/x",
  );
});

test("error codes are found under fetch's TypeError wrapper", () => {
  const network = new TypeError("fetch failed", {
    cause: Object.assign(new Error("getaddrinfo ENOTFOUND"), {
      code: "ENOTFOUND",
    }),
  });
  expect(errorCode(network)).toBe("ENOTFOUND");
  expect(errorCode(new Error("plain"))).toBeNull();
  expect(errorCode("not an error")).toBeNull();
});

test("onChange writes once per distinct failure, recovered once per recovery", () => {
  const lines: string[] = [];
  const failing = (signature: string) => {
    log.onChange("test:poll", signature, () => lines.push(`fail ${signature}`));
  };
  const healthy = () => {
    log.recovered("test:poll", () => lines.push("recovered"));
  };
  healthy();
  failing("ENOTFOUND");
  failing("ENOTFOUND");
  failing("ETIMEDOUT");
  healthy();
  healthy();
  // Another key does not reset this one.
  failing("ENOTFOUND");
  log.recovered("test:other", () => lines.push("other"));
  failing("ENOTFOUND");
  expect(lines).toEqual([
    "fail ENOTFOUND",
    "fail ETIMEDOUT",
    "recovered",
    "fail ENOTFOUND",
  ]);
});

test("a runaway session stops at the byte cap with one final notice", async () => {
  const dir = await directory();
  const file = FileLog.open(dir, { maxBytes: 400 });
  for (let i = 0; i < 50; i++) file.write("INFO", "loop", `line ${String(i)}`);
  file.write("INFO", "loop", "after the cap");
  file.close();
  const text = await readFile(join(dir, "latest.log"), "utf8");
  expect(Buffer.byteLength(text)).toBeLessThan(600);
  expect(text).toContain("Session log limit reached");
  expect(text).not.toContain("after the cap");
  expect(await readdir(dir)).toEqual(["latest.log"]);
});

/** A global sink kept in memory and per-server logs written to real folders. */
function serverLogs() {
  const global: string[] = [];
  const sink: LogSink = {
    write: (level, scope, message, details) =>
      global.push(
        `${level} ${scope} ${message} ${JSON.stringify(details ?? {})}`,
      ),
  };
  setLogSink(sink);
  setServerLogOpener((folder) => FileLog.open(folder));
  const server = async (runtimeId: string) => {
    scopedRuntimes.push(runtimeId);
    return { runtimeId, directory: await directory() };
  };
  const read = (scope: { directory: string }) =>
    readFile(join(scope.directory, "launcher-logs", "latest.log"), "utf8");
  return { global, server, read };
}

test("a server's lines reach its own log and the global one; others only the global", async () => {
  const { global, server, read } = serverLogs();
  const a = await server("server-a");
  log.info("launcher", "Starting");
  withServerLog(a, () => {
    log.info("local", "Preflight", { ramMb: 2048 });
  });
  closeServerLog("server-a");
  const own = await read(a);
  expect(own).toContain("[local] Preflight ramMb=2048");
  expect(own).not.toContain("Starting");
  // The global line names the server it was written for.
  expect(global).toEqual([
    "INFO launcher Starting {}",
    'INFO local Preflight {"runtime":"server-a","ramMb":2048}',
  ]);
});

test("concurrent servers never cross, through awaits, timers and child-process events", async () => {
  const { read, server } = serverLogs();
  const a = await server("server-a");
  const b = await server("server-b");
  // A download started for a server logs from deep inside awaited work, with no id passed.
  const download = async (file: string) => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    log.info("download", "Started", { file });
    await Promise.resolve();
    log.info("download", "Finished", { file });
  };
  const exited = (label: string) =>
    new Promise<void>((resolve) => {
      const child = spawn(process.execPath, ["-e", "0"]);
      child.once("close", () => {
        log.info("paper", "Exited", { label });
        resolve();
      });
    });
  await Promise.all([
    withServerLog(a, () => Promise.all([download("a.jar"), exited("a")])),
    withServerLog(b, () => Promise.all([download("b.jar"), exited("b")])),
  ]);
  closeServerLog("server-a");
  closeServerLog("server-b");
  const own = { a: await read(a), b: await read(b) };
  expect(own.a).toContain("file=a.jar");
  expect(own.a).toContain("label=a");
  expect(own.a).not.toMatch(/b\.jar|label=b/);
  expect(own.b).toContain("file=b.jar");
  expect(own.b).toContain("label=b");
  expect(own.b).not.toMatch(/a\.jar|label=a/);
});

test("a server's log keeps the session archive and redaction; an unwritable folder still logs globally", async () => {
  const { global, server, read } = serverLogs();
  const a = await server("server-a");
  withServerLog(a, () => {
    log.info("local", "first session");
  });
  closeServerLog("server-a");
  withServerLog(a, () => {
    log.error("client", "Refused", { accessToken: "eyJa.b.c", mail: "a@b.io" });
  });
  closeServerLog("server-a");
  const folder = join(a.directory, "launcher-logs");
  const archive = (await readdir(folder)).find((name) =>
    name.endsWith(".log.gz"),
  );
  if (!archive) throw new Error("No archived log");
  expect(
    gunzipSync(await readFile(join(folder, archive))).toString(),
  ).toContain("first session");
  const own = await read(a);
  expect(own).toContain("Refused");
  expect(own).not.toContain("eyJa.b.c");
  expect(own).not.toContain("a@b.io");

  const blocked = await server("server-blocked");
  await writeFile(
    join(blocked.directory, "launcher-logs"),
    "a file, not a folder",
  );
  withServerLog(blocked, () => {
    log.warn("local", "still recorded");
  });
  expect(global.at(-1)).toBe(
    'WARN local still recorded {"runtime":"server-blocked"}',
  );
});
