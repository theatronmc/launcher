import { describe, test } from "bun:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { PaperProcess } from "launcher/main/paper/paper-process.ts";
import {
  eventually,
  execute,
  exited,
  usePaperFixture,
  worker,
} from "launcher-test/fixtures/paper-fixture.ts";

describe("Paper process killed under a real Java child", () => {
  const { fixture, processes } = usePaperFixture();

  test("a killed supervisor still stops Java, and the retry fence holds until Java has saved", async () => {
    const { child, options, runtime } = await fixture("orphan");
    let javaPid: number | undefined;
    try {
      await child.start(options);
      const owner = JSON.parse(
        await readFile(join(runtime, "paper-owner.json"), "utf8"),
      ) as { workerPid: number };
      javaPid = Number(await readFile(join(runtime, "java-pid.txt"), "utf8"));
      // What Electron does to a utility process when the launcher dies.
      process.kill(owner.workerPid, "SIGKILL");
      await eventually(() => !child.snapshot().running);
      const retry = new PaperProcess(worker);
      processes.push(retry);
      await assert.rejects(retry.start(options), /previous local server/);
      await eventually(() => exited(javaPid));
      assert.equal(
        await readFile(join(runtime, "stopped.txt"), "utf8"),
        "saved",
      );
      await retry.start(options);
      await retry.stop();
    } finally {
      if (javaPid && !exited(javaPid)) process.kill(javaPid, "SIGTERM");
    }
  });

  test("the folder stays refused while Java outlives both its relay and its supervisor", async () => {
    const { child, options, runtime } = await fixture("orphan");
    let javaPid: number | undefined;
    try {
      await child.start(options);
      const java = Number(
        await readFile(join(runtime, "java-pid.txt"), "utf8"),
      );
      javaPid = java;
      const owner = async () =>
        JSON.parse(
          await readFile(join(runtime, "paper-owner.json"), "utf8"),
        ) as { workerPid: number; javaPid: number | null };
      const deadline = Date.now() + 3000;
      while ((await owner()).javaPid !== java && Date.now() < deadline)
        await new Promise((resolve) => setTimeout(resolve, 10));
      const { workerPid, javaPid: recorded } = await owner();
      assert.equal(recorded, java, "the owner record names the JVM itself");
      const relay = Number(
        (await execute("ps", ["-o", "ppid=", "-p", String(java)])).stdout,
      );
      // Everything but Java, parents before children, so nothing left can send it stop.
      const doomed = [relay];
      for (const parent of doomed) {
        const { stdout } = await execute("pgrep", ["-P", String(parent)]).catch(
          () => ({ stdout: "" }),
        );
        for (const pid of stdout.split("\n").filter(Boolean).map(Number))
          if (pid !== java) doomed.push(pid);
      }
      for (const pid of [...doomed.slice(1), relay, workerPid])
        process.kill(pid, "SIGKILL");
      await eventually(() => !child.snapshot().running);
      const retry = new PaperProcess(worker);
      processes.push(retry);
      await assert.rejects(retry.start(options), /previous local server/);
      assert.equal(exited(java), false);
      process.kill(java, "SIGTERM");
      await eventually(() => exited(java));
      await retry.start(options);
      await retry.stop();
    } finally {
      if (javaPid && !exited(javaPid)) process.kill(javaPid, "SIGTERM");
    }
  });
});
