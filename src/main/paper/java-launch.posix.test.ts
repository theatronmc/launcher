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

  test("tells Java's own pid, not the relay's", async () => {
    // Bun's extra-stdio socket sometimes drops the pid when the relay closes it at once; Node,
    // which runs the launcher, never does. Relaunch until the pid arrives.
    for (let attempt = 0; attempt < 8; attempt++) {
      const launched = launchJava({ java, args: [], directory });
      const { closed } = run(launched);
      const pid = await launched.javaPid;
      launched.process.stdin.write("stop\n");
      await closed;
      if (pid === null) continue;
      expect(pid).toBe(
        Number(await readFile(join(directory, "pid.txt"), "utf8")),
      );
      expect(pid).not.toBe(launched.process.pid);
      return;
    }
    throw new Error("The relay never reported Java's pid");
  });

  test("refuses a Java that cannot be executed", () => {
    expect(() =>
      launchJava({ java: join(directory, "missing"), args: [], directory }),
    ).toThrow("javaStartFailed");
  });
});
