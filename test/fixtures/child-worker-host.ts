import { spawn } from "node:child_process";
import type { WorkerHost } from "launcher/main/paper/worker-host.ts";

/** Runs the supervisor as a plain child of this runtime, so tests need no Electron. */
export function childWorkerHost(workerPath: string): WorkerHost {
  return {
    launch: () => {
      const worker = spawn(process.execPath, [workerPath], {
        shell: false,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      });
      // A spawn failure is followed by `close`, which main reports as an unexpected stop.
      worker.on("error", () => undefined);
      const { stdout, stderr } = worker;
      if (!stdout || !stderr) throw new Error("Spawned without output pipes");
      return {
        stdout,
        stderr,
        pid: () => worker.pid,
        send: (message) => {
          if (!worker.connected)
            throw new Error("The Paper supervisor has disconnected");
          worker.send(message);
        },
        onMessage: (listener) => {
          worker.on("message", listener);
        },
        onExit: (listener) => {
          worker.once("close", listener);
        },
      };
    },
  };
}
