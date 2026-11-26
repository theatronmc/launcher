import { afterAll, afterEach, beforeAll } from "bun:test";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { PaperProcess } from "launcher/main/paper/paper-process.ts";
import { childWorkerHost } from "launcher-test/fixtures/child-worker-host.ts";

/** A JDK 21 or newer with `javac` and `jar`, to build the fake Paper. */
const JDK = process.env.LAUNCHER_TEST_JAVA_HOME ?? process.env.JAVA_HOME;
export const workerPath =
  process.env.LAUNCHER_TEST_WORKER ??
  join(import.meta.dirname, "../../src/main/paper/paper-worker.ts");
export const worker = childWorkerHost(workerPath);
export const execute = promisify(execFile);

export function exited(pid: number | undefined): boolean {
  if (pid === undefined) return true;
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
}

export async function eventually(check: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("Condition did not settle");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Registers the fake-Paper build and cleanup hooks; call it inside a `describe`. */
export function usePaperFixture() {
  let directory = "";
  let java = "";
  const processes: PaperProcess[] = [];

  async function fixture(mode = "normal") {
    const runtime = await mkdtemp(join(directory, "server-"));
    await copyFile(join(directory, "fixture.jar"), join(runtime, "paper.jar"));
    await writeFile(join(runtime, "mode.txt"), mode);
    const child = new PaperProcess(worker);
    processes.push(child);
    return {
      child,
      options: { java, directory: runtime, ramMb: 512, bedrockPort: 25565 },
      runtime,
    };
  }

  beforeAll(async () => {
    if (!JDK)
      throw new Error(
        "These tests need a JDK 21 or newer: set LAUNCHER_TEST_JAVA_HOME or JAVA_HOME.",
      );
    directory = await mkdtemp(join(tmpdir(), "theatron-paper-process-"));
    const home = JDK;
    java = join(
      home,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    );
    await writeFile(
      join(directory, "Fixture.java"),
      `
import java.nio.file.*;
import java.io.*;
public class Fixture {
 public static void main(String[] args) throws Exception {
  String mode = Files.readString(Path.of("mode.txt"));
  Files.writeString(Path.of("java-pid.txt"), String.valueOf(ProcessHandle.current().pid()));
  Files.writeString(Path.of("arguments.txt"), String.join(" ", args));
  if (mode.equals("fail")) { System.err.println("Fixture failure"); System.exit(3); }
  System.out.println("[12:00:00 INFO]: Done (0.01s)! For help, type \\"help\\"");
  if (mode.equals("crash")) { Thread.sleep(100); System.exit(7); }
  int queries=0;
  BufferedReader input=new BufferedReader(new InputStreamReader(System.in));
  String line;
  while ((line=input.readLine()) != null) {
   if (line.equals("stop") && mode.equals("stalled-stop") && !Files.exists(Path.of("allow-stop.txt"))) continue;
   if (line.equals("stop")) { Thread.sleep(700); System.out.println("Saving worlds"); Files.writeString(Path.of("stopped.txt"), "saved"); return; }
   if (line.startsWith("theatron link ") && mode.equals("link-rejected")) {
    System.out.println("Link non completato: Theatron non ha accettato il link: HTTP 400. token=private-server-detail");
   } else if (line.equals("flood")) {
    for (int i=0;i<1500;i++) System.out.println("hostile <script>alert(1)</script> " + "x".repeat(4000));
    System.out.println("FLOOD_DONE");
   } else if (line.equals("theatron status")) {
    queries++;
    Thread.sleep(20);
    System.out.println("[12:00:00 INFO]: \\033[32m  Install: " + (queries==1 ? "installing" : "ready") + "\\033[0m");
   } else { System.out.println(line); }
  }
  // Paper's tick thread survives console EOF. Model that exact recovery failure.
  if (mode.equals("orphan")) while (true) Thread.sleep(1000);
 }
}
`,
    );
    await execute(
      join(home, "bin", "javac"),
      ["--release", "21", "Fixture.java"],
      { cwd: directory },
    );
    await execute(
      join(home, "bin", "jar"),
      [
        "--create",
        "--file",
        "fixture.jar",
        "--main-class",
        "Fixture",
        "Fixture.class",
      ],
      { cwd: directory },
    );
  });
  afterEach(async () => {
    for (const child of processes.splice(0)) await child.stop();
  });
  afterAll(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
  });

  return { fixture, processes };
}
