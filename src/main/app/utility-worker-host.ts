import type { UtilityProcess, utilityProcess } from "electron";
import type {
  WorkerChild,
  WorkerHost,
} from "launcher/main/paper/worker-host.ts";

type Fork = typeof utilityProcess.fork;

/** Output still buffered when the process exits is read for at most this long. */
const OUTPUT_GRACE_MS = 1000;

function child(utility: UtilityProcess): WorkerChild {
  const { stdout, stderr } = utility;
  if (!stdout || !stderr)
    throw new Error("The Paper supervisor was started without output pipes");
  let exited = false;
  utility.once("exit", () => {
    exited = true;
  });
  const ended = Promise.all(
    [stdout, stderr].map(
      (stream) =>
        new Promise<void>((resolve) => {
          stream.once("end", resolve);
          stream.once("close", resolve);
        }),
    ),
  );
  return {
    stdout,
    stderr,
    pid: () => utility.pid,
    send: (message) => {
      if (exited) throw new Error("The Paper supervisor has exited");
      utility.postMessage(message);
    },
    onMessage: (listener) => {
      utility.on("message", listener);
    },
    onExit: (listener) => {
      utility.once("exit", (code) => {
        let settled = false;
        const settle = () => {
          if (settled) return;
          settled = true;
          listener(code, null);
        };
        void ended.then(settle);
        setTimeout(settle, OUTPUT_GRACE_MS);
      });
    },
    onSpawnError: () => undefined,
  };
}

/** Production host: the supervisor runs as an Electron utility process, without `runAsNode`. */
export function utilityWorkerHost(modulePath: string, fork: Fork): WorkerHost {
  return {
    launch: () =>
      child(
        fork(modulePath, [], {
          stdio: "pipe",
          serviceName: "Theatron Paper supervisor",
        }),
      ),
  };
}
