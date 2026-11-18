/** A console line for the running server; main validates it as a single command first. */
export interface WorkerInput {
  kind: "input";
  line: string;
}

export function workerInput(line: string): WorkerInput {
  return { kind: "input", line };
}

export function isWorkerInput(value: unknown): value is WorkerInput {
  const input = value as Partial<WorkerInput> | null;
  return (
    input?.kind === "input" &&
    typeof input.line === "string" &&
    !/[\r\n]/.test(input.line)
  );
}

/** One running Paper supervisor, as main sees it, whatever process kind carries it. */
export interface WorkerChild {
  readonly stdout: NodeJS.ReadableStream;
  readonly stderr: NodeJS.ReadableStream;
  pid(): number | undefined;
  /** Throws when the supervisor can no longer receive. */
  send(message: unknown): void;
  onMessage(listener: (message: unknown) => void): void;
  /** Once, after the process ended and its output was read to the end. */
  onExit(
    listener: (code: number | null, signal: NodeJS.Signals | null) => void,
  ): void;
  onSpawnError(listener: (error: Error) => void): void;
}

/** Starts Paper supervisors; main/app chooses the process kind. */
export interface WorkerHost {
  launch(): WorkerChild;
}
