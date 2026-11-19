import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";

/**
 * What this test process started: containers by name, processes by PID, directories by path. An
 * exit, SIGINT or SIGTERM removes whatever is still registered, then the signal is raised again.
 * Nothing is matched by name pattern, so a parallel run's resources are never touched.
 */
const containers = new Set<string>();
const pids = new Set<number>();
const directories = new Set<string>();

function removeAll() {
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
  process.once("exit", removeAll);
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.once(signal, () => {
      removeAll();
      process.kill(process.pid, signal);
    });
}

export const owned = {
  container(name: string) {
    install();
    containers.add(name);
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
