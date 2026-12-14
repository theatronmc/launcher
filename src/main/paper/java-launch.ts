import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { Readable } from "node:stream";
import { WorkerError } from "launcher/main/paper/worker-errors.ts";

/*
 * Electron ends a utility process at once when the launcher dies, so the supervisor gets no chance
 * to save the worlds, and Paper ignores console EOF. A shell relay owns Java's console instead: it
 * copies the supervisor's input to Java and, when that input ends, sends `stop` itself. The relay
 * hands its own output streams to Java alone, so their end tells the supervisor that Java is gone
 * and the relay can be released; `wait` returns Java's exit status as the relay's. The relay
 * writes Java's own pid to fd 3: the runtime folder's owner record must name the JVM, which can
 * outlive the relay. Windows has no such shell and runs Java directly.
 */
const CONSOLE_RELAY = [
  "exec 4<&0",
  `{ exec 2>/dev/null 3>&-; cat <&4; printf 'stop\\n'; } | "$@" 3>&- 4<&- &`,
  `echo "$!" >&3`,
  "exec 0</dev/null 1>/dev/null 2>/dev/null 3>&- 4<&-",
  "wait $!",
].join("\n");

export interface JavaLaunch {
  java: string;
  args: string[];
  directory: string;
}

export interface LaunchedJava {
  /** Its stdin is Paper's console; it ends after Java, with Java's exit status. */
  process: ChildProcessWithoutNullStreams;
  /** The JVM's own pid, or null when the relay could not tell it. */
  javaPid: Promise<number | null>;
}

function relayedPid(stream: Readable): Promise<number | null> {
  return new Promise((resolve) => {
    let text = "";
    stream.on("data", (chunk: Buffer) => (text += chunk.toString()));
    stream.once("error", () => {
      resolve(null);
    });
    stream.once("end", () => {
      const pid = Number(text.trim());
      resolve(Number.isSafeInteger(pid) && pid > 0 ? pid : null);
    });
  });
}

export function launchJava(launch: JavaLaunch): LaunchedJava {
  try {
    accessSync(launch.java, constants.X_OK);
  } catch (error) {
    throw new WorkerError("javaStartFailed", error);
  }
  const options = { cwd: launch.directory, shell: false, windowsHide: true };
  if (process.platform === "win32") {
    const java = spawn(launch.java, launch.args, {
      ...options,
      stdio: ["pipe", "pipe", "pipe"],
    });
    return { process: java, javaPid: Promise.resolve(java.pid ?? null) };
  }
  const relay = spawn(
    "/bin/sh",
    ["-c", CONSOLE_RELAY, "theatron-paper", launch.java, ...launch.args],
    { ...options, stdio: ["pipe", "pipe", "pipe", "pipe"] },
  );
  const [, , , pidStream] = relay.stdio;
  let open = 2;
  for (const stream of [relay.stdout, relay.stderr])
    stream.once("end", () => {
      if (--open === 0) relay.stdin.end();
    });
  return {
    process: relay,
    javaPid:
      pidStream instanceof Readable
        ? relayedPid(pidStream)
        : Promise.resolve(null),
  };
}
