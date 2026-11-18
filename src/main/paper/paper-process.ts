import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { t } from "launcher/main/platform/language.ts";
import { EventEmitter } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { basename, isAbsolute } from "node:path";
import { log, SERVER_LOG_FOLDER } from "launcher/main/platform/logger.ts";
import { validPort } from "launcher/main/paper/paper-args.ts";
import { isWorkerErrorCode } from "launcher/main/paper/worker-errors.ts";
import {
  workerInput,
  type WorkerChild,
  type WorkerHost,
} from "launcher/main/paper/worker-host.ts";
import { StringDecoder } from "node:string_decoder";

export interface PaperProcessSnapshot {
  running: boolean;
  paperReady: boolean;
  error: string | null;
}
export interface PaperStart {
  java: string;
  directory: string;
  ramMb: number;
  /** The port Bedrock players use: the front door's, over UDP. */
  bedrockPort: number;
}
const INSTALL_STATES = new Set([
  "idle",
  "plan-conflict",
  "installing",
  "failed",
  "failed-rollback",
  "restart-required",
  "validating",
  "degraded",
  "ready-with-advisories",
  "ready",
]);
const ownedDirectories = new Set<string>();
/** Where earlier launcher versions kept the console capture, beside the world. */
const LEGACY_CONSOLE_LOG = "launcher-console.log";

/** Moves an older launcher's console capture and its rotations into `launcher-logs/`, deleting none. */
function adoptLegacyConsoleLog(directory: string, target: string): void {
  const legacy = join(directory, LEGACY_CONSOLE_LOG);
  for (const suffix of ["", ".1", ".2", ".3"])
    if (existsSync(`${legacy}${suffix}`) && !existsSync(`${target}${suffix}`))
      renameSync(`${legacy}${suffix}`, `${target}${suffix}`);
}
const MAX_LINE = 8192;
const MAX_LOG_LINES = 500;
const MAX_LOG_BYTES = 512 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const OSC_SEQUENCE = new RegExp(
  `${ESC}\\][^${BEL}]*(?:${BEL}|${ESC}\\\\)`,
  "g",
);
const CSI_SEQUENCE = new RegExp(`${ESC}\\[[0-?]*[ -/]*[@-~]`, "g");

function isControlCode(code: number): boolean {
  return code <= 0x1f || (code >= 0x7f && code <= 0x9f);
}

/** Tab and newline are kept; every other C0 and C1 control is dropped. */
function stripControlCharacters(text: string): string {
  let out = "";
  for (const character of text) {
    const code = character.charCodeAt(0);
    if (!isControlCode(code) || code === 0x09 || code === 0x0a)
      out += character;
  }
  return out;
}

/** Owns one Paper process and its bounded, redacted local console. */
export class PaperProcess {
  private child: WorkerChild | null = null;
  private ready = false;
  private lastError: string | null = null;
  private enrollmentFailure: string | null = null;
  private stopping: Promise<void> | null = null;
  private expectedStop = false;
  private readonly events = new EventEmitter();
  private readonly logs: string[] = [];
  private logBytes = 0;
  private logPath: string | null = null;
  private diskLogBytes = 0;
  private diskLogFailed = false;
  private readonly secrets = new Set<string>();
  private statusQueue: Promise<unknown> = Promise.resolve();

  private readonly worker: WorkerHost | undefined;
  constructor(worker?: WorkerHost, directory?: string) {
    this.worker = worker;
    if (directory) this.openLog(directory);
  }

  private openLog(directory: string): void {
    const folder = join(directory, SERVER_LOG_FOLDER);
    this.logPath = join(folder, "console.log");
    try {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      adoptLegacyConsoleLog(directory, this.logPath);
      if (!existsSync(this.logPath)) return;
      this.diskLogBytes = statSync(this.logPath).size;
      if (this.diskLogBytes <= MAX_FILE_BYTES) {
        for (const line of readFileSync(this.logPath, "utf8")
          .split("\n")
          .filter(Boolean))
          this.retain(this.redact(line));
      }
    } catch (error) {
      log.warn("paper", "Console log unavailable; console kept in memory", {
        runtime: basename(directory),
        error,
      });
      this.diskLogFailed = true;
    }
  }

  private retain(line: string): void {
    this.logs.push(line);
    this.logBytes += Buffer.byteLength(line);
    while (this.logs.length > MAX_LOG_LINES || this.logBytes > MAX_LOG_BYTES)
      this.logBytes -= Buffer.byteLength(this.logs.shift() ?? "");
  }

  private persist(line: string): void {
    if (!this.logPath || this.diskLogFailed) return;
    try {
      const entry = `${line}\n`;
      const bytes = Buffer.byteLength(entry);
      if (this.diskLogBytes + bytes > MAX_FILE_BYTES) {
        if (existsSync(`${this.logPath}.3`)) unlinkSync(`${this.logPath}.3`);
        for (let i = 2; i >= 1; i--)
          if (existsSync(`${this.logPath}.${String(i)}`))
            renameSync(
              `${this.logPath}.${String(i)}`,
              `${this.logPath}.${String(i + 1)}`,
            );
        if (existsSync(this.logPath))
          renameSync(this.logPath, `${this.logPath}.1`);
        this.diskLogBytes = 0;
      }
      appendFileSync(this.logPath, entry, { mode: 0o600 });
      this.diskLogBytes += bytes;
    } catch {
      this.diskLogFailed = true;
      this.retain(
        "Impossibile salvare i log su disco; console disponibile in memoria.",
      );
    }
  }

  enrollmentError(): string | null {
    return this.enrollmentFailure;
  }

  isStopping(): boolean {
    return this.child !== null && this.expectedStop;
  }

  snapshot(): PaperProcessSnapshot {
    return {
      running: this.child !== null,
      paperReady: this.ready,
      error: this.lastError,
    };
  }

  /** Settles when the next Paper process exits. */
  closed(): Promise<void> {
    return new Promise((resolve) => this.events.once("closed", resolve));
  }
  /** Main-process diagnostics only; credentials are removed before any line enters this buffer. */
  recentOutput(): readonly string[] {
    return [...this.logs];
  }

  async start(options: PaperStart): Promise<void> {
    if (this.child) throw new AuthoredError("Main.paper.alreadyStarted");
    if (
      !this.worker ||
      !isAbsolute(options.java) ||
      !isAbsolute(options.directory) ||
      !Number.isSafeInteger(options.ramMb) ||
      options.ramMb < 512 ||
      options.ramMb > 1_048_576 ||
      !validPort(options.bedrockPort)
    ) {
      throw new AuthoredError("Main.paper.invalidStartConfig");
    }
    if (ownedDirectories.has(options.directory))
      throw new AuthoredError("Main.paper.alreadyRunningOrStopping");
    ownedDirectories.add(options.directory);
    this.ready = false;
    this.lastError = null;
    this.enrollmentFailure = null;
    this.expectedStop = false;
    if (!this.logPath) this.openLog(options.directory);
    const runtime = basename(options.directory);
    log.info("paper", "Starting", {
      runtime,
      ramMb: options.ramMb,
      java: options.java,
    });
    let child: WorkerChild;
    try {
      child = this.worker.launch();
    } catch (error) {
      ownedDirectories.delete(options.directory);
      log.error("paper", "Could not spawn the supervisor", { runtime, error });
      throw new AuthoredError("Main.paper.runtimeStartFailed");
    }
    let workerError: string | null = null;
    child.onMessage((message: unknown) => {
      const value = message as {
        kind?: unknown;
        code?: unknown;
        detail?: unknown;
      } | null;
      // The worker has no language: it names what went wrong, and the words are chosen here.
      if (value?.kind === "error" && isWorkerErrorCode(value.code)) {
        log.error("paper", "Supervisor reported an error", {
          runtime,
          code: value.code,
          detail: typeof value.detail === "string" ? value.detail : undefined,
        });
        workerError = t(`Main.worker.${value.code}`);
      }
      if (value?.kind === "java-exit") {
        const { code, signal } = value as { code?: unknown; signal?: unknown };
        log.info("paper", "Java exited", {
          runtime,
          code: typeof code === "number" ? code : null,
          signal: typeof signal === "string" ? signal : null,
        });
      }
    });
    this.child = child;
    this.readLines(child.stdout);
    this.readLines(child.stderr);
    const close = (error: string | null) => {
      if (this.child !== child) return;
      this.child = null;
      ownedDirectories.delete(options.directory);
      this.ready = false;
      this.lastError = error;
      this.events.emit("closed");
    };
    child.onSpawnError((error) => {
      log.error("paper", "Could not spawn the supervisor", { runtime, error });
      close(t("Main.paper.runtimeStartFailed"));
    });
    child.onExit((code, signal) => {
      // Exit code and signal tell an OOM kill, a crash and a clean stop apart.
      const clean = this.expectedStop && code === 0 && !signal;
      const fields = { runtime, code, signal, expectedStop: this.expectedStop };
      if (clean) log.info("paper", "Exited", fields);
      else log.warn("paper", "Exited unexpectedly", fields);
      close(workerError ?? (clean ? null : t("Main.paper.unexpectedStop")));
    });
    const ready = this.waitForReady();
    try {
      child.send(options);
    } catch {
      close(t("Main.paper.supervisorStartFailed"));
    }
    await ready;
  }

  private readLines(stream: NodeJS.ReadableStream): void {
    const decoder = new StringDecoder("utf8");
    let pending = "";
    let discardLine = false;
    const consume = (chunk: string) => {
      for (const character of chunk) {
        if (character === "\n") {
          if (!discardLine) this.line(pending);
          pending = "";
          discardLine = false;
        } else if (!discardLine) {
          pending += character;
          if (pending.length > MAX_LINE) {
            pending = "";
            discardLine = true;
          }
        }
      }
    };
    stream.on("data", (chunk: Buffer) => {
      consume(decoder.write(chunk));
    });
    stream.on("end", () => {
      consume(decoder.end());
      if (pending && !discardLine) this.line(pending);
    });
  }

  private redact(raw: string): string {
    // Remove terminal escape sequences, including OSC hyperlinks, before parsing or retention.
    let line = stripControlCharacters(
      raw.replace(OSC_SEQUENCE, "").replace(CSI_SEQUENCE, ""),
    );
    for (const secret of this.secrets)
      line = line.replaceAll(secret, "[redacted]");
    line = line.replace(/(theatron\s+link\s+)\S+/gi, "$1[redacted]");
    return line
      .replace(/(bearer\s+)\S+/gi, "$1[redacted]")
      .replace(
        /((?:token|secret|password|license[-_ ]?key|api[-_ ]?key)["']?\s*[=:]\s*)[^\s,;]+/gi,
        "$1[redacted]",
      )
      .replace(
        /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
        "[redacted]",
      );
  }

  private line(raw: string): void {
    const line = this.redact(raw);
    this.retain(line);
    this.persist(line);
    // Only known terminal link responses stop setup; retryable transport failures stay
    // with the kernel. Never promote arbitrary server output into a UI error message.
    if (
      /\b(?:Link non completato|Theatron rejected the link request|Theatron non ha accettato il link)\b/i.test(
        line,
      ) &&
      /\bHTTP (?:400|401|403|409|422)\b/.test(line)
    )
      this.enrollmentFailure = t("Main.paper.linkRefused");
    if (
      /\b(?:Link token non valido, scaduto o gia usato|The link token is invalid, expired, or already used)\b/i.test(
        line,
      )
    )
      this.enrollmentFailure = t("Main.paper.linkTokenExpired");
    if (/\bDone \([^)]+\)! For help, type ["']help["']/.test(line)) {
      this.ready = true;
      this.events.emit("ready");
    }
    if (/\bStopping (?:the )?server\s*$/i.test(line)) {
      this.expectedStop = true;
      this.ready = false;
    }
    this.events.emit("line", line);
  }

  private waitForReady(): Promise<void> {
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        this.events.off("ready", ready);
        this.events.off("closed", closed);
      };
      const ready = () => {
        clean();
        resolve();
      };
      const closed = () => {
        clean();
        reject(
          AuthoredError.worded(
            this.lastError ?? t("Main.paper.stoppedBeforeStart"),
          ),
        );
      };
      const timer = setTimeout(() => {
        clean();
        this.lastError = t("Main.paper.startTimeout");
        reject(new AuthoredError("Main.paper.startTimeout"));
      }, 10 * 60_000);
      this.events.once("ready", ready);
      this.events.once("closed", closed);
    });
  }

  private write(command: string): void {
    if (!this.child || !this.ready || this.expectedStop)
      throw new AuthoredError("Main.paper.notReady");
    try {
      this.child.send(workerInput(command));
    } catch {
      throw new AuthoredError("Main.paper.notReady");
    }
  }

  sendCommand(input: string): void {
    const command = validatePaperCommand(input);
    if (
      /^(?:(?:minecraft|bukkit|spigot|paper):)?(?:stop|restart)(?:\s|$)/i.test(
        command,
      )
    )
      throw new AuthoredError("Main.paper.useLauncherControls");
    const token = /^(?:theatron:)?theatron\s+link\s+(\S+)/i.exec(command)?.[1];
    if (token) {
      if (this.secrets.size >= 100)
        throw new AuthoredError("Main.paper.tooManyLinkAttemptsLauncher");
      this.secrets.add(token);
    }
    this.write(command);
  }

  /** `theatron link <code>`: the engine's link code, as issued; it names the engine and the root the plugin pins. */
  sendEnrollment(code: string): void {
    this.enrollmentFailure = null;
    if (!/^th1_[A-Za-z0-9_-]{16,512}$/.test(code))
      throw new AuthoredError("Main.paper.invalidLinkToken");
    if (this.secrets.size >= 100)
      throw new AuthoredError("Main.paper.tooManyLinkAttemptsServer");
    this.secrets.add(code);
    this.write(`theatron link ${code}`);
  }

  queryInstallationState(): Promise<string> {
    const result = this.statusQueue.then(() => this.queryStatus());
    this.statusQueue = result.catch(() => undefined);
    return result;
  }

  private queryStatus(): Promise<string> {
    return new Promise((resolve, reject) => {
      const clean = () => {
        clearTimeout(timer);
        this.events.off("line", line);
        this.events.off("closed", closed);
      };
      const line = (value: string) => {
        const state = /\bInstall:\s+([a-z-]+)\s*$/.exec(value)?.[1];
        if (state && INSTALL_STATES.has(state)) {
          clean();
          resolve(state);
        }
      };
      const closed = () => {
        clean();
        reject(new AuthoredError("Main.paper.stoppedDuringCheck"));
      };
      const timer = setTimeout(() => {
        clean();
        reject(new AuthoredError("Main.paper.noCheckResponse"));
      }, 8000);
      this.events.on("line", line);
      this.events.once("closed", closed);
      try {
        this.write("theatron status");
      } catch (error) {
        clean();
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;
    const child = this.child;
    if (!child) return Promise.resolve();
    this.expectedStop = true;
    const stopped = new Promise<void>((resolve, reject) => {
      const closed = () => {
        clearTimeout(timer);
        if (this.lastError) reject(AuthoredError.worded(this.lastError));
        else resolve();
      };
      const timer = setTimeout(() => {
        log.warn("paper", "Stop still running after 60 s", {
          pid: child.pid(),
        });
        this.events.off("closed", closed);
        this.lastError = t("Main.paper.stopStillRunning");
        reject(new AuthoredError("Main.paper.stopStillRunning"));
      }, 60_000);
      this.events.once("closed", closed);
      try {
        child.send(workerInput("stop"));
      } catch {
        /* The supervisor is already ending; its exit settles this stop. */
      }
    });
    this.stopping = stopped.finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }
}

function hasControlOrLineSeparator(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (isControlCode(code) || code === 0x2028 || code === 0x2029) return true;
  }
  return false;
}

export function validatePaperCommand(input: string): string {
  // Single Paper command only: newline, control and Unicode line separators cannot inject another command.
  if (
    typeof input !== "string" ||
    input.length > 1024 ||
    hasControlOrLineSeparator(input)
  )
    throw new AuthoredError("Main.paper.singleCommand");
  const command = input.trim().replace(/^\//, "");
  if (!command) throw new AuthoredError("Main.paper.enterCommand");
  return command;
}
