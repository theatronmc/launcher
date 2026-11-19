import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { rmSync } from "node:fs";

/** Identifies this test process; every container it starts carries it as a label. */
export const RUN_ID = randomBytes(4).toString("hex");
export const RUN_LABEL = `com.theatronmc.conformance.run=${RUN_ID}`;

/**
 * What this test process started: containers by name, processes by PID, directories by path.
 * `removeAll()` (the suite's afterAll) and SIGINT or SIGTERM remove whatever is still registered;
 * the signal is then raised again. Bun's test runner never fires `exit`, so nothing relies on it.
 * Nothing is matched by name pattern, so a parallel run's resources are never touched.
 */
const containers = new Set<string>();
const pids = new Set<number>();
const directories = new Set<string>();

export function removeAll() {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      /* Already gone. */
    }
  }
  pids.clear();
  for (const name of containers)
    spawnSync("docker", ["rm", "-f", "-v", name], { stdio: "ignore" });
  containers.clear();
  for (const path of directories) rmSync(path, { recursive: true, force: true });
  directories.clear();
}

let installed = false;
function install() {
  if (installed) return;
  installed = true;
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      removeAll();
      process.kill(process.pid, signal);
    });
}

const PORT_BUSY = /port is already allocated/i;

export const owned = {
  /**
   * `docker run -d --name <name> <args>`. A container that was created but failed to start is
   * removed; one refused with a name Conflict is someone else's and is left alone. A port Docker
   * has not released yet is retried a few times. Returns the container's remover.
   */
  async start(name: string, args: string[]): Promise<() => void> {
    install();
    let run;
    for (let attempt = 1; ; attempt++) {
      containers.add(name);
      run = spawnSync("docker", ["run", "-d", "--name", name, ...args], {
        encoding: "utf8",
      });
      if (run.status === 0) break;
      if (run.stderr.includes("Conflict")) {
        containers.delete(name);
        break;
      }
      spawnSync("docker", ["rm", "-f", "-v", name], { stdio: "ignore" });
      if (!PORT_BUSY.test(run.stderr) || attempt >= 5) {
        containers.delete(name);
        break;
      }
      containers.delete(name);
      await new Promise((wake) => setTimeout(wake, 500 * attempt));
    }
    if (run.status !== 0)
      throw new Error(`docker run ${name}: ${run.stderr}`);
    return () => {
      containers.delete(name);
      spawnSync("docker", ["rm", "-f", "-v", name], { stdio: "ignore" });
    };
  },
  pid(pid: number | undefined) {
    install();
    if (pid !== undefined) pids.add(pid);
    return () => {
      if (pid !== undefined) pids.delete(pid);
    };
  },
  directory(path: string) {
    install();
    directories.add(path);
    return () => {
      directories.delete(path);
      rmSync(path, { recursive: true, force: true });
    };
  },
};
