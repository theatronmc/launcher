import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { networkInterfaces, totalmem } from "node:os";
import { join } from "node:path";
import extractZip from "extract-zip";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type {
  CreateLocalServer,
  LocalConsoleState,
  LocalOptions,
  LocalPhase,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { freeDiskMb } from "launcher/main/platform/disk-space.ts";
import { javaPlatform } from "launcher/main/platform/java-platform.ts";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";
import { t } from "launcher/main/platform/language.ts";
import {
  errorCode,
  log,
  withServerLog,
} from "launcher/main/platform/logger.ts";
import type { SecretFile } from "launcher/main/platform/secret-file.ts";
import {
  downloadArtifact,
  installJava,
  javaRuntimeDirectory,
  resolveArtifacts,
  type RuntimeArtifacts,
} from "launcher/main/paper/artifacts.ts";
import {
  PaperProcess,
  validatePaperCommand,
} from "launcher/main/paper/paper-process.ts";
import {
  openFrontDoor,
  type FrontDoor,
} from "launcher/main/sharing/front-door.ts";
import {
  RelayLink,
  type RelayEndpoint,
} from "launcher/main/sharing/relay-link.ts";
import { dynmapConfiguration } from "launcher/main/local-servers/dynmap-configuration.ts";
import {
  LocalFilesystem,
  type LocalFileOpener,
} from "launcher/main/local-servers/local-filesystem.ts";
import {
  exists,
  loadJournals,
  readIfExists,
  saveJournal,
  UUID,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";
import { PortAllocator } from "launcher/main/local-servers/local-ports.ts";
import { provision } from "launcher/main/local-servers/provisioning.ts";
import {
  paperGlobalConfiguration,
  readServerSettings,
  replaceSetting,
  serverProperties,
  writeServerSettings,
} from "launcher/main/local-servers/server-settings.ts";

interface Runtime {
  journal: Journal;
  process: PaperProcess;
  frontDoor?: FrontDoor;
  sharing?: RelayLink;
  operation?: Promise<void>;
  abort?: AbortController;
  stopping?: Promise<void>;
  progress: number | null;
  message: string | null;
  linked: boolean;
}

const MIB = 1024 * 1024;

/** Who asked a server to stop, for the log's timeline. */
type StopReason = "user" | "restart" | "quit";

/** One journal per creation request. No imported folders, customer tokens or renderer paths. */
export class LocalServers {
  private readonly runtimes = new Map<string, Runtime>();
  private readonly ports = new PortAllocator();
  private closing = false;
  private unreadableJournals = false;

  constructor(
    private readonly root: string,
    private readonly engineOrigin: string,
    private readonly cloud: RuntimeCloud,
    private readonly secret: (path: string) => SecretFile,
    private readonly workerPath?: string,
    private readonly fileOpener?: LocalFileOpener,
    private readonly relay?: RelayEndpoint,
  ) {}

  get recoveryWarning(): string | null {
    return this.unreadableJournals ? t("Main.local.someUnloadable") : null;
  }

  async initialize() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const { journals, unreadable } = await loadJournals(this.root);
    this.unreadableJournals = unreadable;
    for (const journal of journals) {
      this.runtimes.set(journal.id, this.runtime(journal));
      for (const port of [
        journal.minecraftPort,
        journal.paperPort,
        journal.mapPort,
      ])
        this.ports.claim(port);
    }
    await this.collectJavaRuntimes();
    log.info("local", "Local servers loaded", {
      servers: this.runtimes.size,
      unreadable: this.unreadableJournals,
    });
  }

  private get javaRoot() {
    return join(this.root, "java");
  }

  private javaDirectory(artifacts: RuntimeArtifacts) {
    return javaRuntimeDirectory(this.javaRoot, artifacts.java);
  }

  /**
   * Removes shared JDKs no server references any more (superseded Temurin builds,
   * interrupted extractions). Skipped when a journal is unreadable: its server may
   * still be running a runtime we cannot see it reference.
   */
  private async collectJavaRuntimes() {
    if (this.unreadableJournals) {
      log.info(
        "java",
        "Skipping runtime cleanup: a server journal is unreadable",
      );
      return;
    }
    const keep = new Set<string>();
    let entries: string[];
    try {
      for (const { journal } of this.runtimes.values()) {
        if (!journal.artifacts) continue;
        const dir = this.javaDirectory(journal.artifacts);
        keep.add(dir).add(`${dir}.${journal.artifacts.java.archive}`);
      }
      entries = await readdir(this.javaRoot);
    } catch {
      // No shared runtimes yet, or a journal whose artifacts we cannot read.
      return;
    }
    for (const name of entries) {
      const path = join(this.javaRoot, name);
      if (keep.has(path)) continue;
      await rm(path, { recursive: true, force: true }).then(
        () => {
          log.info("java", "Removed unused runtime", { name });
        },
        (error: unknown) => {
          log.warn("java", "Could not remove unused runtime", { name, error });
        },
      );
    }
  }

  private runtime(journal: Journal): Runtime {
    const runtime: Runtime = {
      journal,
      process: new PaperProcess(this.workerPath, join(this.root, journal.id)),
      progress: null,
      message:
        journal.phase === "failed" ? t("Main.local.prepInterrupted") : null,
      linked: false,
    };
    if (this.relay)
      runtime.sharing = new RelayLink({
        endpoint: this.relay,
        token: () =>
          this.cloud.publicAddressToken(
            journal.tenantId,
            journal.serverId ?? "",
          ),
        frontDoor: () => runtime.frontDoor,
        geyserPort: () =>
          runtime.frontDoor ? runtime.journal.minecraftPort : undefined,
      });
    return runtime;
  }

  private find(id: string): Runtime {
    const runtime = this.runtimes.get(id);
    if (!runtime) throw new AuthoredError("Main.local.notFound");
    return runtime;
  }

  private directory(runtime: Runtime) {
    return join(this.root, runtime.journal.id);
  }

  /** Runs `fn` for this server: its log lines also reach the server's own log. */
  private forServer<T>(runtime: Runtime, fn: () => T): T {
    return withServerLog(
      { runtimeId: runtime.journal.id, directory: this.directory(runtime) },
      fn,
    );
  }

  private save(runtime: Runtime) {
    return saveJournal(this.directory(runtime), runtime.journal);
  }

  tenantOf(id: string): string {
    return this.find(id).journal.tenantId;
  }

  filesystem(id: string): LocalFilesystem {
    return new LocalFilesystem(this.directory(this.find(id)), this.fileOpener);
  }

  consoleState(id: string): LocalConsoleState {
    const runtime = this.find(id);
    const state = runtime.process.snapshot();
    return {
      lines: [...runtime.process.recentOutput()],
      running: state.running,
      paperReady: state.paperReady,
    };
  }

  private propertiesFile(id: string): string {
    return join(this.directory(this.find(id)), "server.properties");
  }

  async settings(id: string): Promise<LocalServerSettings> {
    return readServerSettings(
      (await readIfExists(this.propertiesFile(id))) ?? "",
    );
  }

  /** Paper reads these keys only at boot, and rewrites the file on shutdown: edit a stopped server. */
  async updateSettings(
    id: string,
    settings: LocalServerSettings,
  ): Promise<LocalServerSettings> {
    const runtime = this.find(id);
    if (
      this.closing ||
      runtime.operation ||
      runtime.stopping ||
      runtime.process.isStopping() ||
      runtime.process.snapshot().running
    )
      throw new AuthoredError("Main.local.stopToEditSettings");
    const file = this.propertiesFile(id);
    const text = writeServerSettings(
      (await readIfExists(file)) ?? "",
      settings,
    );
    await writeFile(file, text);
    this.forServer(runtime, () => {
      log.info("local", "Settings updated", {
        runtime: id,
        onlineMode: settings.onlineMode,
      });
    });
    return readServerSettings(text);
  }

  async setOnlineSharing(id: string, enabled: boolean): Promise<void> {
    const runtime = this.find(id);
    const sharing = runtime.sharing;
    if (!runtime.journal.serverId || !sharing)
      throw new AuthoredError("Main.local.finishInstallToShare");
    runtime.journal.onlineSharing = enabled;
    await this.save(runtime);
    this.forServer(runtime, () => {
      log.info("sharing", "Switch", { runtime: id, enabled });
      if (!enabled) sharing.stop();
      else if (runtime.frontDoor) sharing.start();
    });
  }

  /** Logout ends every Public Address; signing in again resumes the servers whose switch is on. */
  accountChanged(signedIn: boolean) {
    for (const runtime of this.runtimes.values()) {
      if (!runtime.journal.onlineSharing || !runtime.frontDoor) continue;
      this.forServer(runtime, () => {
        if (signedIn) runtime.sharing?.start();
        else runtime.sharing?.stop("signed_out");
      });
    }
  }

  private endSharing(runtime: Runtime) {
    if (runtime.journal.onlineSharing) runtime.sharing?.stop("server_stopped");
  }

  sendCommand(id: string, input: string): void {
    const runtime = this.find(id);
    if (
      this.closing ||
      runtime.operation ||
      runtime.stopping ||
      !runtime.process.snapshot().paperReady ||
      !runtime.journal.complete
    )
      throw new AuthoredError("Main.local.waitUntilReady");
    const command = validatePaperCommand(input);
    const lifecycle =
      /^(?:(?:minecraft|bukkit|spigot|paper):)?(stop|restart)(?:\s|$)/i
        .exec(command)?.[1]
        ?.toLowerCase();
    if (lifecycle) {
      this.requestControl(id, lifecycle === "stop" ? "stop" : "restart");
      return;
    }
    runtime.process.sendCommand(command);
  }

  views(tenantIds: readonly string[]): LocalServerView[] {
    const lan = lanIPv4(networkInterfaces());
    return [...this.runtimes.values()]
      .filter((runtime) => tenantIds.includes(runtime.journal.tenantId))
      .map((runtime) => {
        const j = runtime.journal;
        const paper = runtime.process.snapshot();
        return {
          id: j.id,
          serverId: j.serverId,
          name: j.name,
          minecraftVersion: j.target.minecraftVersion,
          ramMb: j.ramMb,
          phase:
            !runtime.operation && j.phase === "ready" && !paper.running
              ? paper.error
                ? "failed"
                : "stopped"
              : runtime.stopping || runtime.process.isStopping()
                ? "stopping"
                : j.phase,
          progress: runtime.progress,
          message: runtime.message ?? paper.error,
          address: j.minecraftPort
            ? `127.0.0.1:${String(j.minecraftPort)}`
            : null,
          lanAddress:
            lan && j.minecraftPort ? `${lan}:${String(j.minecraftPort)}` : null,
          running: paper.running,
          paperReady: paper.paperReady,
          linked: runtime.linked && paper.running,
          complete: j.complete,
          busy: !!runtime.operation || !!runtime.stopping,
          onlineSharing: !!j.onlineSharing,
          sharing: runtime.sharing?.state ?? { kind: "off" },
        };
      });
  }

  /** RAM already promised to servers that are running or being prepared. */
  private allocatedRamMb(except?: string): number {
    return [...this.runtimes.values()]
      .filter(
        (runtime) =>
          runtime.journal.id !== except &&
          (runtime.process.snapshot().running || !!runtime.operation),
      )
      .reduce((sum, runtime) => sum + runtime.journal.ramMb, 0);
  }

  options(targets: PluginReleaseDownload[]): LocalOptions {
    const allocatedRamMb = this.allocatedRamMb();
    const totalRamMb = Math.floor(totalmem() / MIB);
    const maxRamMb = Math.max(
      0,
      Math.floor((totalRamMb - 2048 - allocatedRamMb) / 256) * 256,
    );
    const versions = new Set<string>();
    const available = targets.filter(
      (target) =>
        target.channel === "release" &&
        !versions.has(target.minecraftVersion) &&
        !!versions.add(target.minecraftVersion),
    );
    const recommended =
      available.find((target) => target.featured) ?? available[0];
    return {
      maxRamMb,
      allocatedRamMb,
      recommendedRamMb: Math.min(2048, maxRamMb),
      targets: available.map((target) => ({
        id: target.targetId,
        minecraftVersion: target.minecraftVersion,
        pluginVersion: target.version,
        javaVersion: target.requiredJavaVersion,
        recommended: target === recommended,
      })),
    };
  }

  async create(
    tenantId: string,
    input: CreateLocalServer,
    target: PluginReleaseDownload,
  ) {
    const existing = this.runtimes.get(input.requestId);
    if (existing) {
      const j = existing.journal;
      if (
        j.tenantId !== tenantId ||
        j.name !== input.name ||
        j.ramMb !== input.ramMb ||
        j.target.targetId !== input.targetId
      )
        throw new AuthoredError("Main.local.createRequestReused");
      this.resume(j.id);
      return;
    }
    // The command parser guarantees `true`; a caller that skips it is refused here too.
    const { eulaAccepted } = input as { eulaAccepted: boolean };
    if (!UUID.test(input.requestId) || !eulaAccepted)
      throw new AuthoredError("Main.local.acceptEula");
    await this.preflight(input.ramMb, input.requestId);
    const journal: Journal = {
      v: 1,
      id: input.requestId,
      tenantId,
      serverId: null,
      name: input.name,
      ramMb: input.ramMb,
      target,
      eulaAcceptedAt: new Date().toISOString(),
      phase: "admitting",
      complete: false,
    };
    const runtime = this.runtime(journal);
    await mkdir(this.directory(runtime), { recursive: true, mode: 0o700 });
    await this.save(runtime);
    this.runtimes.set(journal.id, runtime);
    this.resume(journal.id);
  }

  resume(id: string) {
    const runtime = this.find(id);
    if (this.closing || runtime.operation || runtime.stopping) return;
    runtime.abort = new AbortController();
    runtime.message = null;
    const signal = runtime.abort.signal;
    runtime.operation = this.forServer(runtime, () =>
      this.prepare(runtime, signal)
        .catch(async (error: unknown) => {
          if (signal.aborted)
            log.info("local", "Preparation stopped", {
              runtime: id,
              phase: runtime.journal.phase,
            });
          else
            log.error("local", "Preparation failed", {
              runtime: id,
              phase: runtime.journal.phase,
              error,
            });
          runtime.journal.phase = signal.aborted ? "stopped" : "failed";
          runtime.message = signal.aborted
            ? t("Main.local.prepStopped")
            : error instanceof AuthoredError
              ? error.message
              : t("Main.local.prepFailed");
          await this.save(runtime).catch((saveError: unknown) => {
            log.error("local", "Could not save server journal", {
              runtime: id,
              error: saveError,
            });
            runtime.message = t("Main.local.saveFailed");
          });
        })
        .finally(() => {
          runtime.operation = undefined;
          runtime.progress = null;
        }),
    );
  }

  requestControl(id: string, action: "stop" | "restart") {
    const runtime = this.find(id);
    this.forServer(runtime, () => {
      void (action === "stop" ? this.stop(id, "user") : this.restart(id)).catch(
        (error: unknown) => {
          log.error("local", `${action} failed`, { runtime: id, error });
          runtime.message =
            error instanceof AuthoredError
              ? error.message
              : t("Main.local.stopIncomplete");
        },
      );
    });
  }

  stop(id: string, reason: StopReason): Promise<void> {
    const runtime = this.runtimes.get(id);
    if (!runtime)
      return Promise.reject(new AuthoredError("Main.local.notFound"));
    if (runtime.stopping) return runtime.stopping;
    return this.forServer(runtime, () => this.stopScoped(runtime, reason));
  }

  private stopScoped(runtime: Runtime, reason: StopReason): Promise<void> {
    const id = runtime.journal.id;
    runtime.abort?.abort();
    const started = Date.now();
    log.info("local", "Stopping", {
      runtime: id,
      reason,
      running: runtime.process.snapshot().running,
    });
    this.endSharing(runtime);
    runtime.stopping = (async () => {
      await runtime.process.stop();
      await runtime.operation;
      // A phase write already in flight must settle before shutdown is considered complete.
      await runtime.process.stop();
      runtime.linked = false;
      runtime.journal.phase = "stopped";
      await this.save(runtime);
      log.info("local", "Stopped", { runtime: id, ms: Date.now() - started });
    })().finally(() => {
      runtime.stopping = undefined;
    });
    return runtime.stopping;
  }

  async restart(id: string) {
    await this.stop(id, "restart");
    this.resume(id);
  }

  async shutdown() {
    this.closing = true;
    try {
      await Promise.all(
        [...this.runtimes.keys()].map((id) => this.stop(id, "quit")),
      );
    } catch (error) {
      this.closing = false;
      throw error;
    }
  }

  private async phase(
    runtime: Runtime,
    phase: LocalPhase,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    log.info("local", `Phase ${phase}`, { runtime: runtime.journal.id });
    runtime.journal.phase = phase;
    if (phase !== "downloading") runtime.progress = null;
    await this.save(runtime);
  }

  private async preflight(ramMb: number, runtimeId?: string) {
    javaPlatform();
    if (
      !Number.isInteger(ramMb) ||
      ramMb < 1024 ||
      ramMb % 256 !== 0 ||
      ramMb * MIB > totalmem() - 2 * 1024 * MIB
    )
      throw new AuthoredError("Main.local.invalidRam");
    // OS free memory excludes reclaimable caches (especially on macOS). Budget owned
    // JVM heaps against physical RAM; Java still reports actual allocation failure.
    const reservedMb = this.allocatedRamMb(runtimeId);
    if ((ramMb + reservedMb) * MIB > totalmem() - 2 * 1024 * MIB)
      throw new AuthoredError("Main.local.ramAssigned");
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    const freeMb = await freeDiskMb(this.root);
    log.info("local", "Preflight", {
      runtime: runtimeId,
      ramMb,
      reservedMb,
      totalRamMb: Math.round(totalmem() / MIB),
      freeDiskMb: freeMb,
    });
    if (freeMb < 4 * 1024) throw new AuthoredError("Main.local.needDisk");
    const probe = join(this.root, `.write-${randomUUID()}`);
    await writeFile(probe, "", { flag: "wx", mode: 0o600 });
    await rm(probe);
  }

  /** Writes the files Paper, the plugin and Dynmap read at boot, with the launcher's own values. */
  private async configure(runtime: Runtime) {
    const dir = this.directory(runtime);
    const j = runtime.journal;
    j.minecraftPort = await this.ports.allocate(j.minecraftPort, true);
    j.paperPort = await this.ports.allocate(j.paperPort);
    j.mapPort = await this.ports.allocate(j.mapPort);
    log.info("local", "Ports assigned", {
      runtime: j.id,
      minecraft: j.minecraftPort,
      paper: j.paperPort,
      map: j.mapPort,
    });
    await this.save(runtime);
    const properties = join(dir, "server.properties");
    await writeFile(
      properties,
      serverProperties(await readIfExists(properties), j.paperPort),
    );
    await mkdir(join(dir, "config"), { recursive: true });
    const paperGlobal = join(dir, "config", "paper-global.yml");
    await writeFile(
      paperGlobal,
      paperGlobalConfiguration(await readIfExists(paperGlobal)),
    );
    await writeFile(
      join(dir, "eula.txt"),
      `# Accepted in Theatron Launcher at ${j.eulaAcceptedAt}\neula=true\n`,
    );
    const pluginDir = join(dir, "plugins", "Theatron");
    await mkdir(pluginDir, { recursive: true });
    const config = join(pluginDir, "config.yml");
    if (!(await exists(config))) {
      const unpack = join(dir, `.kernel-config-${randomUUID()}`);
      try {
        let expandedBytes = 0;
        await extractZip(join(dir, "plugins", "Theatron.jar"), {
          dir: unpack,
          onEntry(entry) {
            expandedBytes += entry.uncompressedSize;
            if (
              expandedBytes > 512 * MIB ||
              ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000
            )
              throw new AuthoredError("Main.local.invalidPluginArchive");
          },
        });
        await writeFile(
          config,
          await readFile(join(unpack, "config.yml"), "utf8"),
        );
      } finally {
        await rm(unpack, { recursive: true, force: true });
      }
    }
    const yaml = replaceSetting(
      await readFile(config, "utf8"),
      "engine-url",
      JSON.stringify(this.engineOrigin),
      ":",
    );
    await writeFile(config, yaml);
    const mapDir = join(dir, "plugins", "dynmap");
    await mkdir(mapDir, { recursive: true });
    const mapFile = join(mapDir, "configuration.txt");
    const map = dynmapConfiguration(await readIfExists(mapFile), j.mapPort);
    // Tiles drawn under the old two-key stub used another template and scale; mixing them with
    // stock tiles in the same `flat` directory would corrupt the map, so they are re-rendered.
    if (map.staleTiles)
      await rm(join(mapDir, "web", "tiles"), { recursive: true, force: true });
    await writeFile(mapFile, map.text);
  }

  /** Paper never runs without its front door: the door opens first and closes when Paper exits. */
  private async startPaper(runtime: Runtime, java: string) {
    const j = runtime.journal;
    if (j.minecraftPort === undefined || j.paperPort === undefined)
      throw new Error("Ports are not assigned");
    const frontDoor = await openFrontDoor({
      listenPort: j.minecraftPort,
      paperPort: j.paperPort,
    });
    runtime.frontDoor = frontDoor;
    const shut = () => {
      this.endSharing(runtime);
      frontDoor.close();
      if (runtime.frontDoor === frontDoor) runtime.frontDoor = undefined;
    };
    void runtime.process.closed().then(shut);
    try {
      await runtime.process.start({
        java,
        directory: this.directory(runtime),
        ramMb: j.ramMb,
        bedrockPort: j.minecraftPort,
      });
      if (j.onlineSharing) runtime.sharing?.start();
    } catch (error) {
      if (!runtime.process.snapshot().running) shut();
      throw error;
    }
  }

  /**
   * Downloads and installs Java, Paper and the plugin as needed, configures and starts the server,
   * and returns its Java executable.
   */
  private async install(
    runtime: Runtime,
    artifacts: RuntimeArtifacts,
    signal: AbortSignal,
  ): Promise<string> {
    const j = runtime.journal;
    const dir = this.directory(runtime);
    await this.phase(runtime, "downloading", signal);
    const totalBytes =
      artifacts.java.size +
      (j.complete ? 0 : artifacts.paper.size) +
      (j.runtimeInstalled ? 0 : artifacts.plugin.size);
    let completedBytes = 0;
    const component = async <T>(
      label: string,
      size: number,
      run: (progress: (done: number, total: number) => void) => Promise<T>,
    ): Promise<T> => {
      try {
        const result = await run((done) => {
          runtime.progress = Math.floor(
            ((completedBytes + done) * 100) / totalBytes,
          );
        });
        completedBytes += size;
        runtime.progress = Math.floor((completedBytes * 100) / totalBytes);
        return result;
      } catch (error) {
        // The code (ETIMEDOUT, EPERM…) is what support asks for first; the log has the rest.
        const code = errorCode(error);
        throw new AuthoredError(
          "Main.local.componentFailed",
          {
            label,
            reason:
              error instanceof AuthoredError
                ? error.message
                : t("Main.local.downloadFailed", {
                    hasCode: code ? "true" : "false",
                    code: code ?? "",
                  }),
          },
          { cause: error },
        );
      }
    };
    // Per-server runtimes predate the shared one. Reclaim them only when no supervisor
    // owns this directory: a JVM left by an earlier launcher session still runs from there.
    if (!(await exists(join(dir, "paper-owner.json"))))
      for (const legacy of ["java", "java.zip"])
        await rm(join(dir, legacy), { recursive: true, force: true }).catch(
          (error: unknown) => {
            log.warn("java", "Could not remove per-server runtime", {
              runtime: j.id,
              legacy,
              error,
            });
          },
        );
    const java = await component("Java", artifacts.java.size, (progress) =>
      installJava(
        artifacts.java,
        this.javaDirectory(artifacts),
        signal,
        progress,
      ),
    );
    if (!j.complete)
      await component("Paper", artifacts.paper.size, (progress) =>
        downloadArtifact(
          artifacts.paper,
          join(dir, "paper.jar"),
          signal,
          progress,
        ),
      );
    await mkdir(join(dir, "plugins"), { recursive: true });
    if (!j.runtimeInstalled)
      await component("Theatron", artifacts.plugin.size, (progress) =>
        downloadArtifact(
          artifacts.plugin,
          join(dir, "plugins", "Theatron.jar"),
          signal,
          progress,
        ),
      );
    return java;
  }

  private async prepare(runtime: Runtime, signal: AbortSignal) {
    const j = runtime.journal;
    await this.cloud.authorize(j.tenantId, j.complete);
    if (!j.serverId) {
      await this.phase(runtime, "admitting", signal);
      j.serverId = (
        await this.cloud.admit(j.tenantId, {
          name: j.name,
          declaredMinecraftVersion: j.target.minecraftVersion,
          type: "PRIVATE",
          creationRequestId: j.id,
        })
      ).id;
      await this.save(runtime);
    }
    if (!runtime.process.snapshot().running) {
      await this.preflight(j.ramMb, j.id);
      if (!j.artifacts) {
        j.artifacts = await resolveArtifacts(j.target);
        await this.save(runtime);
      }
      const java = await this.install(runtime, j.artifacts, signal);
      await this.phase(runtime, "preparing", signal);
      await this.configure(runtime);
      j.runtimeInstalled = true;
      await this.save(runtime);
      await this.cloud.authorize(j.tenantId, j.complete);
      await this.phase(runtime, "starting", signal);
      signal.throwIfAborted();
      await this.startPaper(runtime, java);
    }
    if (j.complete) {
      runtime.linked = false;
      await this.phase(runtime, "ready", signal);
      return;
    }
    await provision({
      journal: j,
      directory: this.directory(runtime),
      paper: runtime.process,
      cloud: this.cloud,
      secret: this.secret,
      signal,
      setPhase: (phase) => this.phase(runtime, phase, signal),
      setLinked: (linked) => {
        runtime.linked = linked;
      },
      relaunch: async () => {
        const artifacts = j.artifacts;
        if (!artifacts) throw new Error("Missing runtime artifacts");
        const java = await installJava(
          artifacts.java,
          this.javaDirectory(artifacts),
          signal,
        );
        await this.cloud.authorize(j.tenantId, j.complete);
        await this.configure(runtime);
        signal.throwIfAborted();
        await this.startPaper(runtime, java);
      },
    });
  }
}
