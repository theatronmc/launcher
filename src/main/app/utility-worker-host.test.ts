import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import type { UtilityProcess } from "electron";
import { utilityWorkerHost } from "launcher/main/app/utility-worker-host.ts";

class FakeUtility extends EventEmitter {
  readonly posted: unknown[] = [];
  pid: number | undefined = 41;
  constructor(
    readonly stdout: PassThrough | null = new PassThrough(),
    readonly stderr: PassThrough | null = new PassThrough(),
  ) {
    super();
  }
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

function launch(utility = new FakeUtility()) {
  const forks: unknown[][] = [];
  const host = utilityWorkerHost(
    "/app.asar/dist/main/paper-worker.cjs",
    (...args) => {
      forks.push(args);
      return utility as unknown as UtilityProcess;
    },
  );
  return { child: host.launch(), utility, forks };
}

describe("the utility process worker host", () => {
  test("forks the bundled supervisor with piped output", () => {
    const { child, forks } = launch();
    expect(forks).toEqual([
      [
        "/app.asar/dist/main/paper-worker.cjs",
        [],
        { stdio: "pipe", serviceName: "Theatron Paper supervisor" },
      ],
    ]);
    expect(child.pid()).toBe(41);
  });

  test("posts messages until the process exits, then refuses", () => {
    const { child, utility } = launch();
    child.send({ kind: "input", line: "list" });
    expect(utility.posted).toEqual([{ kind: "input", line: "list" }]);
    utility.emit("exit", 0);
    expect(() => {
      child.send({ kind: "input", line: "stop" });
    }).toThrow("has exited");
  });

  test("passes the supervisor's messages to main", () => {
    const { child, utility } = launch();
    const received: unknown[] = [];
    child.onMessage((message) => received.push(message));
    utility.emit("message", { kind: "java-exit", code: 0, signal: null });
    expect(received).toEqual([{ kind: "java-exit", code: 0, signal: null }]);
  });

  test("reports the exit only after the output was read to the end", async () => {
    const { child, utility } = launch();
    const exits: unknown[] = [];
    child.onExit((code, signal) => exits.push([code, signal]));
    utility.emit("exit", 3);
    await new Promise((resolve) => setImmediate(resolve));
    expect(exits).toEqual([]);
    utility.stdout?.end();
    utility.stderr?.end();
    utility.stdout?.resume();
    utility.stderr?.resume();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(exits).toEqual([[3, null]]);
  });

  test("reports the exit anyway when the output never ends", async () => {
    const { child, utility } = launch();
    const exits: unknown[] = [];
    child.onExit((code) => exits.push(code));
    utility.emit("exit", 1);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    expect(exits).toEqual([1]);
  });

  test("refuses a process started without output pipes", () => {
    expect(() => launch(new FakeUtility(null, null))).toThrow("output pipes");
  });
});
