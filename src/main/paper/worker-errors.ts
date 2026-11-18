/**
 * What the Paper supervisor (`paper-worker.ts`, a separate process with no language) tells the
 * launcher went wrong. Main words each code from the catalog (`Main.worker.<code>`).
 */
export const WORKER_ERROR_CODES = [
  "previousServerStopping",
  "invalidStartConfig",
  "javaStartFailed",
  "exclusiveControlFailed",
] as const;
export type WorkerErrorCode = (typeof WORKER_ERROR_CODES)[number];

export function isWorkerErrorCode(value: unknown): value is WorkerErrorCode {
  return (WORKER_ERROR_CODES as readonly unknown[]).includes(value);
}
/** Raised by the worker's single-owner check; its `code` is what reaches the launcher. */
export class WorkerError extends Error {
  constructor(
    readonly code: WorkerErrorCode,
    cause?: unknown,
  ) {
    super(code, { cause });
  }
}
