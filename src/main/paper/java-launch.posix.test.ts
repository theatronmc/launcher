import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  launchJava,
  type LaunchedJava,
} from "launcher/main/paper/java-launch.ts";

let directory: string;
let java: string;

function run({ process: child }: LaunchedJava) {
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.resume();
  const closed = new Promise<number | null>((resolve) =>
    child.once("close", resolve),
  );
  return { output: () => output, closed };
}

describe("the console relay", () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "theatron-java-launch-"));
    java = join(directory, "java");
    // Like Paper: echoes commands, saves on stop, and ignores console EOF.
    await writeFile(
      java,
      `#!/bin/sh
echo "$$" > pid.txt
while IFS= read -r line; do
  echo "got:$line"
  if [ "$line" = stop ]; then echo saved > saved.txt; exit 4; fi
done
sleep 30
`,
    );
    await chmod(java, 0o755);
  });
  afterAll(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  test("passes the supervisor's commands to Java and ends with Java's exit code", async () => {
    const launched = launchJava({ java, args: [], directory });
    const { output, closed } = run(launched);
    launched.process.stdin.write("say hi\nstop\n");
    expect(await closed).toBe(4);
    expect(output()).toBe("got:say hi\ngot:stop\n");
  });

  test("sends stop itself when the supervisor's input ends", async () => {
    const launched = launchJava({ java, args: [], directory });
    const { output, closed } = run(launched);
    launched.process.stdin.write("say hi\n");
    launched.process.stdin.end();
    expect(await closed).toBe(4);
    expect(output()).toBe("got:say hi\ngot:stop\n");
  });

  // Run under Node, the launcher's runtime: Bun's extra-stdio socket drops the pid in about a third
  // of launches, so a Bun-side launch would be flaky and prove nothing about production.
  test("tells Java's own pid, not the relay's", async () => {
    const harness = join(directory, "harness.mjs");
    const built = await Bun.build({
      entrypoints: [
        new URL(
          "../../../test/fixtures/java-launch-harness.ts",
          import.meta.url,
        ).pathname,
      ],
      target: "node",
      outdir: directory,
      naming: "harness.mjs",
    });
    expect(built.success).toBe(true);
    const node = Bun.spawn(["node", harness, java, directory], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    });
    let stdout: string;
    try {
      stdout = await new Response(node.stdout).text();
      expect(await node.exited).toBe(0);
    } finally {
      node.kill();
    }
    const reported = JSON.parse(stdout) as {
      javaPid: number | null;
      relayPid: number;
    };
    expect(reported.javaPid).toBe(
      Number(await readFile(join(directory, "pid.txt"), "utf8")),
    );
    expect(reported.javaPid).not.toBe(reported.relayPid);
  });

  test("refuses a Java that cannot be executed", () => {
    expect(() =>
      launchJava({ java: join(directory, "missing"), args: [], directory }),
    ).toThrow("javaStartFailed");
  });
});
