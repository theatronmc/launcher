/**
 * The supervisor's link to main: Electron's parent port in a utility process, Node IPC otherwise.
 * Either way the supervisor ends with its parent, as Electron ends a utility process; Java's
 * console relay then stops Paper.
 */
export interface WorkerChannel {
  /** Settles once the message is handed over, or at once when there is nobody to receive it. */
  send(message: unknown): Promise<void>;
  onMessage(listener: (message: unknown) => void): void;
}

interface ParentPortLike {
  on(event: "message", listener: (event: { data: unknown }) => void): unknown;
  postMessage(message: unknown): void;
}

export interface WorkerProcessLike {
  parentPort?: ParentPortLike;
  connected?: boolean;
  send?: (message: unknown, callback: (error: Error | null) => void) => boolean;
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "disconnect", listener: () => void): unknown;
  exit(code: number): never;
}

function parentPortChannel(port: ParentPortLike): WorkerChannel {
  return {
    // The post is written to the pipe synchronously; one more turn lets a caller exit after it.
    send: (message) => {
      port.postMessage(message);
      return new Promise((resolve) => setImmediate(resolve));
    },
    onMessage: (listener) => {
      port.on("message", (event) => {
        listener(event.data);
      });
    },
  };
}

function ipcChannel(
  host: WorkerProcessLike,
  send: NonNullable<WorkerProcessLike["send"]>,
): WorkerChannel {
  host.on("disconnect", () => host.exit(1));
  return {
    send: (message) =>
      new Promise((resolve) => {
        if (host.connected !== true) {
          resolve();
          return;
        }
        send.call(host, message, () => {
          resolve();
        });
      }),
    onMessage: (listener) => {
      host.on("message", listener);
    },
  };
}

export function parentChannel(host: WorkerProcessLike): WorkerChannel {
  if (host.parentPort) return parentPortChannel(host.parentPort);
  if (host.send) return ipcChannel(host, host.send);
  throw new Error("The Paper supervisor runs only as a child of the launcher");
}
