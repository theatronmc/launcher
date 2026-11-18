import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launchJava } from "launcher/main/paper/java-launch.ts";

let directory: string;
let java: string;

function run(child: ChildProcessWithoutNullStreams) {
  let output = "";
  child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.resume();
  const closed = new Promise<number | null>((resolve) =>
    child.once("close", resolve),
  );
  return { output: () => output, closed };
}

describe.skipIf(process.platform === "win32")("the console relay", () => {
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), "theatron-java-launch-"));
    java = join(directory, "java");
    // Like Paper: echoes commands, saves on stop, and ignores console EOF.
    await writeFile(
      java,
      `#!/bin/sh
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
    const child = launchJava({ java, args: [], directory });
    const { output, closed } = run(child);
    child.stdin.write("say hi\nstop\n");
    expect(await closed).toBe(4);
    expect(output()).toBe("got:say hi\ngot:stop\n");
  });

  test("sends stop itself when the supervisor's input ends", async () => {
    const child = launchJava({ java, args: [], directory });
    const { output, closed } = run(child);
    child.stdin.write("say hi\n");
    child.stdin.end();
    expect(await closed).toBe(4);
    expect(output()).toBe("got:say hi\ngot:stop\n");
  });

  test("refuses a Java that cannot be executed", () => {
    expect(() =>
      launchJava({ java: join(directory, "missing"), args: [], directory }),
    ).toThrow("javaStartFailed");
  });
});
