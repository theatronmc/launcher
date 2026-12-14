import { describe, expect, test } from "bun:test";
import { isWorkerInput, workerInput } from "launcher/main/paper/worker-host.ts";

describe("a console input message", () => {
  test("carries one line", () => {
    expect(isWorkerInput(workerInput("say hello"))).toBe(true);
  });

  test("is refused when it could carry a second command or is not input", () => {
    for (const value of [
      workerInput("say hi\nstop"),
      workerInput("say hi\rstop"),
      { kind: "input", line: 3 },
      { java: "/java" },
      null,
    ])
      expect(isWorkerInput(value)).toBe(false);
  });
});
