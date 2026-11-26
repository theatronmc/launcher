import { describe, test } from "bun:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PaperProcess } from "launcher/main/paper/paper-process.ts";
import {
  eventually,
  exited,
  usePaperFixture,
  worker,
  workerPath,
} from "launcher-test/fixtures/paper-fixture.ts";

describe("Paper process with a real Java child", () => {
  const { fixture, processes } = usePaperFixture();

  test("awaits readiness, rejects duplicate, serializes status and saves on stop", async () => {
    const { child, options, runtime } = await fixture();
    const starting = child.start(options);
    assert.equal(child.snapshot().paperReady, false);
    await assert.rejects(child.start(options), /already running/);
    await starting;
    assert.deepEqual(child.snapshot(), {
      running: true,
      paperReady: true,
      error: null,
    });
    await assert.rejects(child.start(options), /already running/);
    assert.deepEqual(
      await Promise.all([
        child.queryInstallationState(),
        child.queryInstallationState(),
      ]),
      ["installing", "ready"],
    );
    assert.equal(
      await readFile(join(runtime, "arguments.txt"), "utf8"),
      "nogui",
    );
    await Promise.all([child.stop(), child.stop()]);
    assert.deepEqual(child.snapshot(), {
      running: false,
      paperReady: false,
      error: null,
    });
    assert.equal(await readFile(join(runtime, "stopped.txt"), "utf8"), "saved");
    await child.start(options);
    await child.stop();
  });
  test("redacts enrollment token before retaining output and refuses command injection", async () => {
    const { child, options } = await fixture();
    await child.start(options);
    const token = "private-enrollment-token-123456789";
    child.sendCommand(`theatron link ${token}`);
    await eventually(() =>
      child.recentOutput().some((line) => line.includes("[redacted]")),
    );
    assert.ok(!child.recentOutput().join("\n").includes(token));
    assert.throws(() => {
      child.sendCommand(`theatron link ${token}\nstop`);
    }, /single command/);
  });
  test("reports boot failure, spawn failure and unexpected exit without raw details", async () => {
    const failed = await fixture("fail");
    await assert.rejects(failed.child.start(failed.options));
    assert.equal(failed.child.snapshot().running, false);
    const missing = await fixture();
    await assert.rejects(
      missing.child.start({
        ...missing.options,
        java: join(missing.runtime, "missing-java"),
      }),
      /Couldn’t start the local Java runtime/,
    );
    const crashed = await fixture("crash");
    await crashed.child.start(crashed.options);
    await eventually(() => !crashed.child.snapshot().running);
    assert.equal(
      crashed.child.snapshot().error,
      "The local server stopped unexpectedly.",
    );
    await assert.rejects(crashed.child.queryInstallationState(), /isn’t ready/);
  });

  test("the launcher's death ends its supervisor, and Java still saves before another owner can launch", async () => {
    const { options, runtime } = await fixture("orphan");
    const parentFile = join(runtime, "parent.mjs");
    await writeFile(
      parentFile,
      `import { PaperProcess } from ${JSON.stringify(new URL("../src/main/paper/paper-process.ts", import.meta.url).href)};
import { childWorkerHost } from ${JSON.stringify(new URL("fixtures/child-worker-host.ts", import.meta.url).href)};
const child = new PaperProcess(childWorkerHost(${JSON.stringify(workerPath)}));
await child.start(${JSON.stringify(options)});
console.log("PARENT_READY");
`,
    );
    // Same flags as this run: logger.ts needs transform-types, not strip-only.
    const parent = spawn(process.execPath, [...process.execArgv, parentFile], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let javaPid: number | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error("Parent fixture readiness timeout"));
        }, 5000);
        parent.stdout.on("data", (chunk: Buffer) => {
          if (chunk.toString().includes("PARENT_READY")) {
            clearTimeout(timeout);
            resolve();
          }
        });
        parent.once("exit", () => {
          clearTimeout(timeout);
          reject(new Error("Parent fixture exited before readiness"));
        });
      });
      javaPid = Number(await readFile(join(runtime, "java-pid.txt"), "utf8"));
      parent.kill("SIGKILL");
      await new Promise<void>((resolve) =>
        parent.once("exit", () => {
          resolve();
        }),
      );
      const retry = new PaperProcess(worker);
      processes.push(retry);
      await assert.rejects(retry.start(options), /previous local server/);
      assert.equal(
        Number(await readFile(join(runtime, "java-pid.txt"), "utf8")),
        javaPid,
        "retry must not spawn another JVM while the old owner saves",
      );
      const deadline = Date.now() + 5000;
      let saved = false;
      while (Date.now() < deadline) {
        saved = await readFile(join(runtime, "stopped.txt"), "utf8").then(
          (value) => value === "saved",
          () => false,
        );
        if (saved) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(
        saved,
        true,
        "the supervised child must receive stop after its parent dies",
      );
      await eventually(() => exited(javaPid));
      await retry.start(options);
      await retry.stop();
    } finally {
      if (parent.exitCode === null && parent.signalCode === null)
        parent.kill("SIGKILL");
      if (javaPid) {
        try {
          process.kill(javaPid, "SIGTERM");
        } catch (error) {
          assert.equal((error as NodeJS.ErrnoException).code, "ESRCH");
        }
      }
    }
  });

  test("durable ownership refuses a live recorded process without signaling it", async () => {
    const { child, options, runtime } = await fixture();
    await writeFile(
      join(runtime, "paper-owner.json"),
      JSON.stringify({
        v: 1,
        token: "existing-owner",
        workerPid: process.pid,
        javaPid: process.pid,
      }),
    );
    await assert.rejects(child.start(options), /previous local server/);
    assert.equal(child.snapshot().running, false);
    assert.equal(
      (
        JSON.parse(
          await readFile(join(runtime, "paper-owner.json"), "utf8"),
        ) as { workerPid: number }
      ).workerPid,
      process.pid,
    );
  });

  test("stop issued immediately after start does not leave a running child", async () => {
    const { child, options } = await fixture();
    const starting = child.start(options).catch((error: unknown) => {
      assert.match(String(error), /stopped before it finished starting/);
    });
    await child.stop();
    await starting;
    assert.equal(child.snapshot().running, false);
  });

  test("human console bounds hostile output, rotates redacted logs and survives reopen", async () => {
    const { child, options, runtime } = await fixture();
    await child.start(options);
    for (const input of [
      "say hello\nstop",
      "say hello\rstop",
      "say\0bad",
      "x".repeat(1025),
      "say hi\u2028stop",
    ])
      assert.throws(() => {
        child.sendCommand(input);
      }, /single command/);
    assert.throws(() => {
      child.sendCommand("/minecraft:stop");
    }, /launcher’s stop and restart/);
    assert.throws(() => {
      child.sendCommand("/restart");
    }, /launcher’s stop and restart/);
    child.sendCommand(
      'say <script>alert(1)</script> token=never-persist-this {"password":"private-password"} Authorization: Bearer private-access',
    );
    await eventually(() =>
      child.recentOutput().some((line) => line.includes("token=[redacted]")),
    );
    const logs = join(runtime, "launcher-logs");
    const disk = await readFile(join(logs, "console.log"), "utf8");
    assert.ok(!disk.includes("never-persist-this"));
    assert.ok(!disk.includes("private-password"));
    assert.ok(!disk.includes("private-access"));
    assert.ok(
      disk.includes("<script>alert(1)</script>"),
      "markup stays inert text for renderer",
    );
    child.sendCommand("flood");
    await eventually(() =>
      child.recentOutput().some((line) => line === "FLOOD_DONE"),
    );
    assert.ok(child.recentOutput().length <= 500);
    assert.ok(Buffer.byteLength(child.recentOutput().join("")) <= 512 * 1024);
    const files = (await readdir(logs)).filter((name) =>
      name.startsWith("console.log"),
    );
    assert.equal(files.length, 4);
    for (const name of files)
      assert.ok((await stat(join(logs, name))).size <= 1024 * 1024);
    await child.stop();
    const reopened = new PaperProcess(worker, runtime);
    assert.ok(reopened.recentOutput().some((line) => line === "FLOOD_DONE"));
    assert.equal(reopened.snapshot().running, false);
  });

  test("shutdown timeout keeps Java alive and a later retry saves the world", async () => {
    const { child, options, runtime } = await fixture("stalled-stop");
    await child.start(options);
    await assert.rejects(child.stop(), /stays on/);
    assert.equal(child.snapshot().running, true);
    assert.equal(child.isStopping(), true);
    await writeFile(join(runtime, "allow-stop.txt"), "ready");
    await child.stop();
    assert.equal(child.snapshot().running, false);
    assert.equal(await readFile(join(runtime, "stopped.txt"), "utf8"), "saved");
  }, 75_000);

  test("terminal enrollment rejection fails with an authored message and resets for retry", async () => {
    const { child, options } = await fixture("link-rejected");
    await child.start(options);
    child.sendCommand("say Link non completato: HTTP 500.");
    await eventually(() =>
      child.recentOutput().some((line) => line.includes("HTTP 500")),
    );
    assert.equal(
      child.enrollmentError(),
      null,
      "retryable responses stay with kernel recovery",
    );
    child.sendEnrollment("th1_private-enrollment-code-123456789");
    await eventually(() => child.enrollmentError() !== null);
    assert.equal(
      child.enrollmentError(),
      "Theatron refused the link. Check that the plugin is up to date and try again.",
    );
    assert.ok(
      !child.recentOutput().join("\n").includes("private-server-detail"),
    );
    child.sendEnrollment("th1_private-enrollment-code-987654321");
    assert.equal(child.enrollmentError(), null);
    await eventually(() => child.enrollmentError() !== null);
    await child.stop();
    await child.start(options);
    assert.equal(child.enrollmentError(), null);
  });
});
