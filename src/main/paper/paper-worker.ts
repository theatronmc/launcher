/** Packaged Node helper: survives launcher death long enough to save and stop its Paper child. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import {
  openSync,
  closeSync,
  readFileSync,
  writeFileSync,
  renameSync,
  unlinkSync,
} from "node:fs";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { isRecord } from "launcher/shared/core/guards.ts";
import { paperJavaArgs, validPort } from "launcher/main/paper/paper-args.ts";
import {
  WorkerError,
  type WorkerErrorCode,
} from "launcher/main/paper/worker-errors.ts";

interface OwnerRecord {
  v: 1;
  token: string;
  workerPid: number;
  javaPid: number | null;
}
let child: ChildProcessWithoutNullStreams | null = null;
let ownerPath: string | null = null;
let owner: OwnerRecord | null = null;
let stopping = false;
let started = false;
let parentGone = false;

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ESRCH";
  }
}
function validPid(value: unknown): boolean {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
function validRecord(value: unknown): value is OwnerRecord {
  return (
    isRecord(value) &&
    value.v === 1 &&
    typeof value.token === "string" &&
    validPid(value.workerPid) &&
    (value.javaPid === null || validPid(value.javaPid))
  );
}
function acquire(directory: string): void {
  const path = join(directory, "paper-owner.json");
  try {
    const previous = JSON.parse(readFileSync(path, "utf8")) as unknown;
    // An interrupted PID publication is ambiguous; never guess that a JVM is gone.
    if (
      !validRecord(previous) ||
      alive(previous.workerPid) ||
      previous.javaPid === null ||
      alive(previous.javaPid)
    )
      throw new WorkerError("previousServerStopping");
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  // Main has one in-flight owner per directory and Electron owns one application instance.
  // Exclusive creation also refuses a helper already claiming this runtime.
  const fd = openSync(path, "wx", 0o600);
  ownerPath = path;
  owner = { v: 1, token: randomUUID(), workerPid: process.pid, javaPid: null };
  try {
    writeFileSync(fd, JSON.stringify(owner));
  } finally {
    closeSync(fd);
  }
}
function publishJava(pid: number): void {
  if (!owner || !ownerPath) throw new Error("Missing runtime owner");
  owner.javaPid = pid;
  const temporary = `${ownerPath}.${owner.token}.tmp`;
  writeFileSync(temporary, JSON.stringify(owner), { mode: 0o600 });
  renameSync(temporary, ownerPath);
}
function release(): void {
  if (!ownerPath || !owner) return;
  try {
    const current = JSON.parse(readFileSync(ownerPath, "utf8")) as OwnerRecord;
    if (current.token === owner.token) unlinkSync(ownerPath);
  } catch {
    /* A damaged owner record stays fail-closed for the next start. */
  }
}
/** `code` is worded by the launcher for the user; `detail` (the raw error) only reaches its log. */
function report(code: WorkerErrorCode, error?: unknown): void {
  const detail =
    error instanceof Error
      ? `${(error as NodeJS.ErrnoException).code ?? error.name}: ${error.message}`
      : undefined;
  if (process.connected)
    process.send?.({ kind: "error", code, detail }, () => undefined);
}
function stop(): void {
  parentGone = true;
  if (stopping) return;
  stopping = true;
  // Do not end stdin: Paper ignores EOF; only its stop command saves the worlds and exits.
  if (child?.stdin.writable) child.stdin.write("stop\n");
  else if (!child) {
    release();
    process.exit(0);
  }
}
process.on("disconnect", stop);
process.stdin.on("end", stop);
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
process.stdout.on("error", stop);
process.stderr.on("error", stop);
process.stdin.on("data", (chunk: Buffer) => {
  // Before readiness main can only send stop. If it beats the IPC start message,
  // cancel startup instead of dropping the command and leaving an unwanted JVM.
  if (!child) {
    stop();
    return;
  }
  if (!stopping && child.stdin.writable) child.stdin.write(chunk);
});
process.once("message", (message: unknown) => {
  if (started || parentGone || !process.connected) {
    stop();
    return;
  }
  started = true;
  const value = message as {
    java?: unknown;
    directory?: unknown;
    ramMb?: unknown;
    bedrockPort?: unknown;
  } | null;
  if (
    typeof value?.java !== "string" ||
    !isAbsolute(value.java) ||
    typeof value.directory !== "string" ||
    !isAbsolute(value.directory) ||
    typeof value.ramMb !== "number" ||
    !Number.isSafeInteger(value.ramMb) ||
    value.ramMb < 512 ||
    value.ramMb > 1_048_576 ||
    !validPort(value.bedrockPort)
  ) {
    report("invalidStartConfig");
    process.exit(1);
  }
  try {
    acquire(value.directory);
    child = spawn(value.java, paperJavaArgs(value.ramMb, value.bedrockPort), {
      cwd: value.directory,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    child.stdin.on("error", () => undefined);
    // Always drain Java's streams, even after the parent closes its pipes.
    for (const [source, destination] of [
      [child.stdout, process.stdout],
      [child.stderr, process.stderr],
    ] as const) {
      source.on("data", (chunk: Buffer) => {
        if (!parentGone && !destination.write(chunk)) source.pause();
      });
      destination.on("drain", () => source.resume());
      destination.on("error", () => source.resume());
      process.on("disconnect", () => source.resume());
    }
    child.once("error", (error) => {
      report("javaStartFailed", error);
    });
    child.once("close", (code, signal) => {
      child = null;
      release();
      const exit = () => process.exit(code ?? 1);
      if (!process.connected) return exit();
      // Log-only: the JVM's own code and signal (an OOM kill) are lost in the worker's exit.
      process.send?.({ kind: "java-exit", code, signal }, exit);
      setTimeout(exit, 1000).unref();
    });
    if (child.pid) publishJava(child.pid);
  } catch (error) {
    report(
      error instanceof WorkerError ? error.code : "exclusiveControlFailed",
      error,
    );
    if (child) stop();
    else {
      release();
      process.exit(1);
    }
  }
});
