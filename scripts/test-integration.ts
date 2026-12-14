/*
 * Runs the tests that need more than the default suite's environment. Before anything runs it checks
 * every prerequisite and lists what is missing: a JDK 21 or newer (`LAUNCHER_TEST_JAVA_HOME` or
 * `JAVA_HOME`), a private LAN IPv4 address, the relay binary (built with `cargo build` in `../relay`
 * when that is possible; `RELAY_BIN` names another) and the plugin jar the real Paper suite loads
 * (built in the core checkout, `THEATRON_CORE_DIR`, default `../theatron`). Nothing here skips.
 * Files are `test/*.integration.ts` and `test/*.system.ts`, selected by platform like the default suite.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join, resolve } from "node:path";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";
import { platformFiles, root, runTests } from "launcher-scripts/test-runner.ts";

const RELAY_BIN =
  process.env.RELAY_BIN ??
  resolve(root, "..", "relay/target/debug/theatron-relay");
const REQUIRED_JAVA = 21;
const PLUGIN_LANE = "paper-1.21.4";

function jdkProblem(): string | null {
  const home = process.env.LAUNCHER_TEST_JAVA_HOME ?? process.env.JAVA_HOME;
  const need = `a JDK ${String(REQUIRED_JAVA)} or newer`;
  if (!home) return `${need}: set LAUNCHER_TEST_JAVA_HOME or JAVA_HOME`;
  const exe = process.platform === "win32" ? ".exe" : "";
  const tool = (name: string) => join(home, "bin", name + exe);
  const absent = ["java", "javac", "jar"].filter(
    (name) => !existsSync(tool(name)),
  );
  if (absent.length > 0)
    return `${need}: ${home}/bin has no ${absent.join(", ")} (a JRE is not enough)`;
  const result = spawnSync(tool("java"), ["-version"], { encoding: "utf8" });
  const text = `${result.stderr}${result.stdout}`;
  const [first, second] = (/version "(\d+)(?:\.(\d+))?/.exec(text) ?? []).slice(
    1,
  );
  if (result.error || !first)
    return `${need}: ${tool("java")} did not report a version`;
  const major = first === "1" ? Number(second) : Number(first);
  return major >= REQUIRED_JAVA
    ? null
    : `${need}: Java ${String(major)} found in ${home}`;
}

function relayProblem(): string | null {
  if (existsSync(RELAY_BIN)) return null;
  const relayDir = resolve(root, "..", "relay");
  const cargo = spawnSync("cargo", ["--version"], { stdio: "ignore" });
  if (!process.env.RELAY_BIN && cargo.status === 0 && existsSync(relayDir)) {
    console.log(`Relay binary missing: running cargo build in ${relayDir}`);
    const build = spawnSync("cargo", ["build"], {
      cwd: relayDir,
      stdio: "inherit",
    });
    if (build.status === 0 && existsSync(RELAY_BIN)) return null;
  }
  return process.env.RELAY_BIN
    ? `the relay binary at RELAY_BIN (${RELAY_BIN}) does not exist`
    : `the relay binary at ${RELAY_BIN}: run cargo build in the relay repository, or set RELAY_BIN`;
}

function pluginProblem(): string | null {
  const coreDir = resolve(
    process.env.THEATRON_CORE_DIR ?? join(root, "..", "theatron"),
  );
  const jar = join(
    coreDir,
    "apps/plugin/build/targets",
    PLUGIN_LANE,
    "libs",
    `theatron-plugin-${PLUGIN_LANE}.jar`,
  );
  return existsSync(jar)
    ? null
    : `the plugin jar ${jar}: build the ${PLUGIN_LANE} target in the core checkout (THEATRON_CORE_DIR)`;
}

const missing = [
  jdkProblem(),
  lanIPv4(networkInterfaces())
    ? null
    : "a private LAN IPv4 address: connect to a network",
  relayProblem(),
  pluginProblem(),
].filter((problem) => problem !== null);

if (missing.length > 0) {
  console.error("test:integration cannot run; missing:");
  for (const problem of missing) console.error(`  - ${problem}`);
  process.exit(1);
}

const files = platformFiles(["test/*.integration.ts", "test/*.system.ts"]);
process.exit(await runTests(files, 300000));
