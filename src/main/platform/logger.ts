import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { AsyncLocalStorage } from "node:async_hooks";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";

/**
 * The launcher's own diagnostic log, Minecraft-style: `latest.log` for this session,
 * earlier sessions gzipped to `YYYY-MM-DD-N.log.gz` and kept for a fixed number of days.
 * Writes are synchronous so the line explaining a crash reaches disk before the crash.
 * Every line is redacted: users send this file to support.
 */
export type LogLevel = "INFO" | "WARN" | "ERROR";
/** Primitive facts printed as `key=value`; `error` is expanded below the line. */
export interface LogDetails {
  error?: unknown;
  [key: string]: unknown;
}

const LATEST = "latest.log";
const MAX_SESSION_BYTES = 20 * 1024 * 1024;
const ARCHIVE = /^(\d{4}-\d{2}-\d{2})-(\d+)\.log\.gz$/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/** The OS account name sits in every local path and is often the person's real name. */
function homeRedactions(home: string): [RegExp, string][] {
  const forms = new Set([home, home.replaceAll("\\", "/")]);
  return [
    ...[...forms]
      .filter((form) => form.length > 1)
      .map(
        (form) =>
          [new RegExp(escapeRegExp(form), "gi"), "~"] as [RegExp, string],
      ),
    // Other accounts' homes (another user's path in an error) keep only their shape.
    [/(\/Users\/|\/home\/|[A-Za-z]:[\\/]Users[\\/])[^\\/\s"':]+/gi, "$1<user>"],
  ];
}
const REDACTIONS: [RegExp, string][] = [
  // JWTs (access tokens, enrollment tokens).
  [/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[redacted]"],
  [/(Bearer\s+)\S+/gi, "$1[redacted]"],
  // Credential-looking keys in JSON, key=value and query strings.
  [
    /((?:access|refresh|enrollment|id)?_?token|refreshToken|accessToken|password|secret|cookie|authorization|verifier|challenge)(["']?\s*[:=]\s*["']?)[^\s"'&,;}]+/gi,
    "$1$2[redacted]",
  ],
  [/([?&](?:code|state)=)[^&\s"']+/gi, "$1[redacted]"],
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]"],
  // Any other long opaque value: opaque refresh tokens, hashes, keys.
  [/\b[A-Za-z0-9_-]{40,}\b/g, "[redacted]"],
  ...homeRedactions(homedir()),
];
export function redact(text: string): string {
  return REDACTIONS.reduce(
    (out, [pattern, to]) => out.replace(pattern, to),
    text,
  );
}

/**
 * The first errno-style code along the cause chain. `fetch` hides ENOTFOUND,
 * ECONNRESET and certificate codes one level down, under `TypeError: fetch failed`.
 */
export function errorCode(error: unknown): string | null {
  for (let e = error, depth = 0; e instanceof Error && depth < 4; depth++) {
    const code = (e as NodeJS.ErrnoException).code;
    if (typeof code === "string") return code;
    e = e.cause;
  }
  return null;
}

/** Error → lines with everything a support read needs: code, syscall, path, status, cause chain. */
export function describeError(error: unknown, depth = 0): string[] {
  if (!(error instanceof Error)) return [`thrown: ${String(error)}`];
  const e = error as Error & Record<string, unknown>;
  const facts = ["code", "errno", "syscall", "path", "dest", "status"]
    .filter((key) => e[key] !== undefined && e[key] !== null)
    .map((key) => `${key}=${String(e[key])}`);
  const lines = [
    `${e.name}: ${e.message}${facts.length ? ` (${facts.join(" ")})` : ""}`,
  ];
  const stack = e.stack
    ?.split("\n")
    .slice(1, 9)
    .map((line) => line.trim());
  if (stack?.length) lines.push(...stack.map((line) => `  ${line}`));
  if (e.cause !== undefined && depth < 3)
    lines.push(
      ...describeError(e.cause, depth + 1).map((line, i) =>
        i ? line : `caused by ${line}`,
      ),
    );
  return lines;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");
function day(date: Date): string {
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function timestamp(date: Date): string {
  return `${day(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}
function formatDetails(details?: LogDetails): string {
  if (!details) return "";
  const parts = Object.entries(details)
    .filter(([key, value]) => key !== "error" && value !== undefined)
    .map(
      ([key, value]) =>
        `${key}=${typeof value === "string" && /\s/.test(value) ? JSON.stringify(value) : String(value)}`,
    );
  return parts.length ? ` ${parts.join(" ")}` : "";
}

/** Gzips `latest.log` into the first free `YYYY-MM-DD-N.log.gz` of the day it was last written. */
function archiveLatest(directory: string): void {
  const latest = join(directory, LATEST);
  if (!existsSync(latest)) return;
  const stats = statSync(latest);
  if (stats.size === 0) {
    unlinkSync(latest);
    return;
  }
  const prefix = day(stats.mtime);
  let n = 1;
  while (existsSync(join(directory, `${prefix}-${String(n)}.log.gz`))) n++;
  const target = join(directory, `${prefix}-${String(n)}.log.gz`);
  writeFileSync(`${target}.tmp`, gzipSync(readFileSync(latest)), {
    mode: 0o600,
  });
  renameSync(`${target}.tmp`, target);
  unlinkSync(latest);
}
function pruneArchives(
  directory: string,
  now: Date,
  retentionDays: number,
): void {
  const cutoff = day(new Date(now.getTime() - retentionDays * 86_400_000));
  for (const name of readdirSync(directory)) {
    const match = ARCHIVE.exec(name);
    if (match && match[1] < cutoff) unlinkSync(join(directory, name));
  }
}

export interface LogSink {
  write(
    level: LogLevel,
    scope: string,
    message: string,
    details?: LogDetails,
  ): void;
  close?(): void;
}
export class FileLog implements LogSink {
  private fd: number | null = null;
  private bytes = 0;
  private constructor(
    private readonly clock: () => Date,
    private readonly maxBytes: number,
  ) {}
  /** Archives the previous session and prunes old archives: the only compression, at startup. */
  static open(
    directory: string,
    options: {
      retentionDays?: number;
      clock?: () => Date;
      maxBytes?: number;
    } = {},
  ): FileLog {
    const clock = options.clock ?? (() => new Date());
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    archiveLatest(directory);
    pruneArchives(directory, clock(), options.retentionDays ?? 14);
    const log = new FileLog(clock, options.maxBytes ?? MAX_SESSION_BYTES);
    log.fd = openSync(join(directory, LATEST), "a", 0o600);
    return log;
  }
  write(
    level: LogLevel,
    scope: string,
    message: string,
    details?: LogDetails,
  ): void {
    if (this.fd === null) return;
    const head = `[${timestamp(this.clock())}] [${level}] [${scope}] ${message}${formatDetails(details)}`;
    const body =
      details?.error === undefined
        ? []
        : describeError(details.error).map((line) => `    ${line}`);
    let entry = redact([head, ...body].join("\n")) + "\n";
    const size = Buffer.byteLength(entry);
    try {
      if (this.bytes + size > this.maxBytes) {
        // A runaway loop must not fill the disk. The session's first 20 MB hold the cause.
        entry = `[${timestamp(this.clock())}] [WARN] [log] Session log limit reached; further lines dropped until restart\n`;
        writeSync(this.fd, entry);
        closeSync(this.fd);
        this.fd = null;
        return;
      }
      this.bytes += writeSync(this.fd, entry);
    } catch {
      // Logging must never take the launcher down with it.
    }
  }
  close(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
  }
}

let sink: LogSink | null = null;
/** Installs the process-wide sink. Until then (and in tests) logging is a no-op. */
export function setLogSink(next: LogSink | null): void {
  sink = next;
}

/** The server a piece of work is done for: its lines also go to that server's own log. */
export interface ServerLogScope {
  runtimeId: string;
  /** The server's directory; its log lives in `launcher-logs/` inside it. */
  directory: string;
}
/** The folder, inside a server's directory, holding the launcher's files about that server. */
export const SERVER_LOG_FOLDER = "launcher-logs";
const serverScope = new AsyncLocalStorage<ServerLogScope>();
let openServerSink: ((directory: string) => LogSink) | null = null;
/** Opened lazily, once per launcher session; `null` records a folder that could not be opened. */
const serverSinks = new Map<string, LogSink | null>();
/**
 * Enables per-server logs: `open` receives a server's `launcher-logs/` folder. Until then
 * (and in tests that do not set it) lines inside a server scope reach only the global sink.
 */
export function setServerLogOpener(
  open: ((directory: string) => LogSink) | null,
): void {
  openServerSink = open;
}
/**
 * Runs `fn` for one server. Every `log` call inside it — awaited downloads, Java installs and
 * child-process events included — is also written to that server's log.
 */
export function withServerLog<T>(scope: ServerLogScope, fn: () => T): T {
  return serverScope.run(scope, fn);
}
/** Closes and forgets a server's log; the next line in its scope opens a new session. */
export function closeServerLog(runtimeId: string): void {
  serverSinks.get(runtimeId)?.close?.();
  serverSinks.delete(runtimeId);
}
function serverSink(scope: ServerLogScope): LogSink | null {
  if (!openServerSink) return null;
  if (!serverSinks.has(scope.runtimeId)) {
    let opened: LogSink | null = null;
    try {
      opened = openServerSink(join(scope.directory, SERVER_LOG_FOLDER));
    } catch {
      // A server whose folder cannot be written still logs globally.
    }
    serverSinks.set(scope.runtimeId, opened);
  }
  return serverSinks.get(scope.runtimeId) ?? null;
}
function write(
  level: LogLevel,
  scope: string,
  message: string,
  details?: LogDetails,
): void {
  const server = serverScope.getStore();
  if (!server) return sink?.write(level, scope, message, details);
  // The global log names the server on every line it did not already name.
  const { runtime, ...rest } = details ?? {};
  sink?.write(level, scope, message, {
    runtime: runtime ?? server.runtimeId,
    ...rest,
  });
  serverSink(server)?.write(level, scope, message, details);
}
const lastSignature = new Map<string, string>();
export const log = {
  info(scope: string, message: string, details?: LogDetails) {
    write("INFO", scope, message, details);
  },
  warn(scope: string, message: string, details?: LogDetails) {
    write("WARN", scope, message, details);
  },
  error(scope: string, message: string, details?: LogDetails) {
    write("ERROR", scope, message, details);
  },
  /**
   * For conditions re-checked on a timer (polling, reachability): runs `write` only when
   * `signature` differs from the last failure recorded under `key`.
   */
  onChange(key: string, signature: string, write: () => void) {
    if (lastSignature.get(key) === signature) return;
    lastSignature.set(key, signature);
    write();
  },
  /** Clears `key`'s failure; runs `write` only if there was one to recover from. */
  recovered(key: string, write: () => void) {
    if (lastSignature.delete(key)) write();
  },
};
