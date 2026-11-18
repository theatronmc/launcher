import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, watch } from "node:fs";
import { resolve } from "node:path";
import electron from "electron";

const executable: unknown = electron;
if (typeof executable !== "string")
  throw new Error("Electron executable unavailable");
const electronExecutable: string = executable;

const root = resolve(import.meta.dir, "..");
const inputs = ["src", "scripts/build.ts", "vite.config.ts"];
const ignored = new Set(["node_modules", "dist", ".git"]);

let child: ReturnType<typeof Bun.spawn> | undefined;
const state = { closing: false };
// A function call keeps the compiler from assuming the flag cannot change across awaits.
const isClosing = () => state.closing;
let building = false;
let pending = false;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastFingerprint: string | undefined;
const watchers: ReturnType<typeof watch>[] = [];

function fingerprint(): string {
  const hash = createHash("sha256");
  const visit = (path: string) => {
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).sort()) {
        if (!ignored.has(name)) visit(resolve(path, name));
      }
    } else {
      hash.update(path);
      hash.update(readFileSync(path));
    }
  };
  for (const input of inputs) visit(resolve(root, input));
  return hash.digest("hex");
}

async function stopElectron() {
  if (child?.exitCode !== null) return;
  // The main process maps SIGTERM to app.quit(), which waits for the Java processes it owns.
  child.kill("SIGTERM");
  await child.exited;
  child = undefined;
}

async function rebuild() {
  if (isClosing()) return;
  let next: string;
  try {
    next = fingerprint();
  } catch {
    // An editor's atomic save can briefly remove a file; the next change event retries.
    return;
  }
  if (next === lastFingerprint) return;
  lastFingerprint = next;
  pending = true;
  if (building) return;
  building = true;
  try {
    while (pending && !isClosing()) {
      pending = false;
      console.log("[launcher:watch] Building...");
      const run = Bun.spawn([process.execPath, "scripts/build.ts"], {
        cwd: root,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      });
      if ((await run.exited) !== 0) {
        console.error("[launcher:watch] Build failed; waiting for edits.");
        continue;
      }
      if (isClosing()) break;
      await stopElectron();
      if (isClosing()) break;
      child = Bun.spawn([electronExecutable, "."], {
        cwd: root,
        stdin: "ignore",
        stdout: "inherit",
        stderr: "inherit",
      });
      console.log("[launcher:watch] Electron ready; watching src/.");
    }
  } finally {
    building = false;
  }
}

for (const path of inputs) {
  watchers.push(
    watch(resolve(root, path), { recursive: true }, (_event, name) => {
      if (name?.includes("node_modules")) return;
      clearTimeout(timer);
      timer = setTimeout(() => void rebuild(), 500);
    }),
  );
}

async function close() {
  if (state.closing) return;
  state.closing = true;
  clearTimeout(timer);
  for (const watcher of watchers) watcher.close();
  await stopElectron();
}
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
await rebuild();
