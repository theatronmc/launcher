import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  parentChannel,
  type WorkerProcessLike,
} from "launcher/main/paper/worker-channel.ts";

class FakePort extends EventEmitter {
  readonly posted: unknown[] = [];
  postMessage(message: unknown) {
    this.posted.push(message);
  }
}

class FakeIpc extends EventEmitter {
  connected = true;
  readonly sent: unknown[] = [];
  readonly exits: number[] = [];
  send = (message: unknown, callback: (error: Error | null) => void) => {
    this.sent.push(message);
    setImmediate(() => {
      callback(null);
    });
    return true;
  };
  exit = (code: number): never => {
    this.exits.push(code);
    return undefined as never;
  };
}

describe("the supervisor's channel in a utility process", () => {
  const port = new FakePort();
  const host = Object.assign(new FakeIpc(), { parentPort: port });
  const channel = parentChannel(host);

  test("prefers the parent port and unwraps each message event", () => {
    const received: unknown[] = [];
    channel.onMessage((message) => received.push(message));
    port.emit("message", { data: { kind: "input", line: "list" } });
    expect(received).toEqual([{ kind: "input", line: "list" }]);
  });

  test("posts to the parent port", async () => {
    await channel.send({ kind: "error", code: "javaStartFailed" });
    expect(port.posted).toEqual([{ kind: "error", code: "javaStartFailed" }]);
    expect(host.sent).toEqual([]);
  });
});

describe("the supervisor's channel as a Node child", () => {
  test("settles a send once Node IPC hands it over", async () => {
    const ipc = new FakeIpc();
    const channel = parentChannel(ipc);
    await channel.send({ kind: "java-exit", code: 0, signal: null });
    expect(ipc.sent).toEqual([{ kind: "java-exit", code: 0, signal: null }]);
  });

  test("ends the supervisor with its parent, as Electron does", () => {
    const ipc = new FakeIpc();
    parentChannel(ipc);
    ipc.connected = false;
    ipc.emit("disconnect");
    expect(ipc.exits).toEqual([1]);
  });

  test("settles at once and sends nothing without a parent", async () => {
    const ipc = new FakeIpc();
    ipc.connected = false;
    await parentChannel(ipc).send({ kind: "error", code: "javaStartFailed" });
    expect(ipc.sent).toEqual([]);
  });

  test("passes Node IPC messages through", () => {
    const ipc = new FakeIpc();
    const received: unknown[] = [];
    parentChannel(ipc).onMessage((message) => received.push(message));
    ipc.emit("message", { java: "/java" });
    expect(received).toEqual([{ java: "/java" }]);
  });
});

test("refuses to run without a parent to report to", () => {
  expect(() =>
    parentChannel(new EventEmitter() as unknown as WorkerProcessLike),
  ).toThrow("child of the launcher");
});
