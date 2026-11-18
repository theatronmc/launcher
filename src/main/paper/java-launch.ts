import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { WorkerError } from "launcher/main/paper/worker-errors.ts";

/*
 * Electron ends a utility process at once when the launcher dies, so the supervisor gets no chance
 * to save the worlds, and Paper ignores console EOF. A shell relay owns Java's console instead: it
 * copies the supervisor's input to Java and, when that input ends, sends `stop` itself. The relay
 * hands its own output streams to Java alone, so their end tells the supervisor that Java is gone
 * and the relay can be released; `wait` returns Java's exit status as the relay's. Windows has no
 * such shell and runs Java directly.
 */
const CONSOLE_RELAY = [
  "exec 3<&0",
  `{ cat <&3; printf 'stop\\n'; } 2>/dev/null | "$@" 3<&- &`,
  "exec 0</dev/null 1>/dev/null 2>/dev/null 3<&-",
  "wait $!",
].join("\n");

export interface JavaLaunch {
  java: string;
  args: string[];
  directory: string;
}

export function launchJava(launch: JavaLaunch): ChildProcessWithoutNullStreams {
  try {
    accessSync(launch.java, constants.X_OK);
  } catch (error) {
    throw new WorkerError("javaStartFailed", error);
  }
  const options = {
    cwd: launch.directory,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"],
    windowsHide: true,
  };
  if (process.platform === "win32")
    return spawn(launch.java, launch.args, options);
  const relay = spawn(
    "/bin/sh",
    ["-c", CONSOLE_RELAY, "theatron-paper", launch.java, ...launch.args],
    options,
  );
  let open = 2;
  for (const stream of [relay.stdout, relay.stderr])
    stream.once("end", () => {
      if (--open === 0) relay.stdin.end();
    });
  return relay;
}
