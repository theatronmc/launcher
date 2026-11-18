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
  send = (message: unknown, callback: (error: Error | null) => void) => {
    this.sent.push(message);
    setImmediate(() => {
      callback(null);
    });
    return true;
  };
}

describe("the supervisor's channel in a utility process", () => {
  const port = new FakePort();
  const host = Object.assign(new EventEmitter(), {
    parentPort: port,
    send: () => true,
  }) as unknown as WorkerProcessLike;
  const channel = parentChannel(host);

  test("prefers the parent port and unwraps each message event", () => {
    const received: unknown[] = [];
    channel.onMessage((message) => received.push(message));
    port.emit("message", { data: { kind: "input", line: "list" } });
    expect(received).toEqual([{ kind: "input", line: "list" }]);
  });

  test("posts to the parent port and stays connected", async () => {
    await channel.send({ kind: "error", code: "javaStartFailed" });
    expect(port.posted).toEqual([{ kind: "error", code: "javaStartFailed" }]);
    expect(channel.connected()).toBe(true);
  });
});

describe("the supervisor's channel as a Node child", () => {
  test("settles a send once Node IPC hands it over", async () => {
    const ipc = new FakeIpc();
    const channel = parentChannel(ipc);
    await channel.send({ kind: "java-exit", code: 0, signal: null });
    expect(ipc.sent).toEqual([{ kind: "java-exit", code: 0, signal: null }]);
  });

  test("settles at once and sends nothing after the parent is gone", async () => {
    const ipc = new FakeIpc();
    const channel = parentChannel(ipc);
    const gone: string[] = [];
    channel.onDisconnect(() => gone.push("disconnect"));
    ipc.connected = false;
    ipc.emit("disconnect");
    await channel.send({ kind: "error", code: "javaStartFailed" });
    expect(ipc.sent).toEqual([]);
    expect(gone).toEqual(["disconnect"]);
    expect(channel.connected()).toBe(false);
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
