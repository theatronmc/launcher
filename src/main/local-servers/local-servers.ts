import { mkdir } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type {
  CreateLocalServer,
  LocalConsoleState,
  LocalOptions,
  LocalPhase,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { relayEndpoint } from "launcher/main/instance/origins.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";
import { t } from "launcher/main/platform/language.ts";
import { log, withServerLog } from "launcher/main/platform/logger.ts";
import type { SecretFile } from "launcher/main/platform/secret-file.ts";
import {
  installJava,
  javaRuntimeDirectory,
  resolveArtifacts,
  type RuntimeArtifacts,
} from "launcher/main/paper/artifacts.ts";
import { PaperProcess } from "launcher/main/paper/paper-process.ts";
import { openFrontDoor } from "launcher/main/sharing/front-door.ts";
import type { RelayEndpoint } from "launcher/main/sharing/relay-link.ts";
import { removeUnusedJavaRuntimes } from "launcher/main/local-servers/java-cleanup.ts";
import { configureServer } from "launcher/main/local-servers/local-configuration.ts";
import {
  consoleState,
  parseConsoleInput,
} from "launcher/main/local-servers/local-console.ts";
import {
  LocalFilesystem,
  type LocalFileOpener,
} from "launcher/main/local-servers/local-filesystem.ts";
import { installServer } from "launcher/main/local-servers/local-installation.ts";
import {
  loadJournals,
  saveJournal,
  UUID,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";
import { localOptions } from "launcher/main/local-servers/local-options.ts";
import { PortAllocator } from "launcher/main/local-servers/local-ports.ts";
import { preflight } from "launcher/main/local-servers/local-preflight.ts";
import type { LocalRuntime } from "launcher/main/local-servers/local-runtime.ts";
import {
  applyAccountChange,
  applySharingSwitch,
  createSharing,
  endSharing,
} from "launcher/main/local-servers/local-sharing.ts";
import {
  readLocalSettings,
  writeLocalSettings,
} from "launcher/main/local-servers/local-settings.ts";
import { provision } from "launcher/main/local-servers/provisioning.ts";

/** Who asked a server to stop, for the log's timeline. */
type StopReason = "user" | "restart" | "quit";

/**
 * One journal per creation request. No imported folders, customer tokens or renderer paths.
 *
 * Servers take their engine and relay from the bound instance, the one the launcher works with
 * now. Journals do not yet record which instance a server belongs to, so the instance is only
 * rebound while no server is running.
 */
export class LocalServers {
  private readonly runtimes = new Map<string, LocalRuntime>();
  private readonly ports = new PortAllocator();
  private closing = false;
  private unreadableJournals = false;
  private relay: RelayEndpoint | null = null;
  /** The profile servers were last bound to; it outlives an unbinding. */
  private profileId: string | null = null;

  /** `relayCa` is a development CA for the relay's certificate; packaged builds never pass one. */
  constructor(
    private readonly root: string,
    private instance: ActiveInstance | null,
    private readonly cloud: RuntimeCloud,
    private readonly secret: (path: string) => SecretFile,
    private readonly workerPath?: string,
    private readonly fileOpener?: LocalFileOpener,
    private readonly relayCa?: string,
  ) {
    this.relay = this.relayOf(instance);
    this.profileId = instance?.profileId ?? null;
  }

  private relayOf(instance: ActiveInstance | null): RelayEndpoint | null {
    if (!instance?.relayEndpoint) return null;
    const { host, port } = relayEndpoint(instance.relayEndpoint);
    return { host, port, ca: this.relayCa };
  }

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
    try {
      for (const { journal } of this.runtimes.values()) {
        if (!journal.artifacts) continue;
        const dir = this.javaDirectory(journal.artifacts);
        keep.add(dir).add(`${dir}.${journal.artifacts.java.archive}`);
      }
    } catch {
      // A journal whose artifacts we cannot read.
      return;
    }
    await removeUnusedJavaRuntimes(this.javaRoot, keep);
  }

  private runtime(journal: Journal): LocalRuntime {
    const runtime: LocalRuntime = {
      journal,
      process: new PaperProcess(this.workerPath, join(this.root, journal.id)),
      progress: null,
      message:
        journal.phase === "failed" ? t("Main.local.prepInterrupted") : null,
      linked: false,
    };
    if (this.relay)
      runtime.sharing = createSharing(runtime, this.relay, this.cloud);
    return runtime;
  }

  /** Whether any server is running, or being prepared or stopped. */
  busy(): boolean {
    return [...this.runtimes.values()].some(
      (runtime) =>
        !!runtime.operation ||
        !!runtime.stopping ||
        runtime.process.snapshot().running,
    );
  }

  /**
   * Points every server at `instance`'s engine and relay; null leaves them without one and ends
   * Online Sharing. Servers in use stay with the profile they were started under: binding another
   * profile is refused until they stop.
   */
  bindInstance(instance: ActiveInstance | null): void {
    if (instance && instance.profileId !== this.profileId && this.busy())
      throw new AuthoredError("Main.errors.stopServersToSwitch");
    const relay = this.relayOf(instance);
    this.instance = instance;
    if (instance) this.profileId = instance.profileId;
    if (relay?.host === this.relay?.host && relay?.port === this.relay?.port)
      return;
    this.relay = relay;
    for (const runtime of this.runtimes.values()) {
      runtime.sharing?.stop("signed_out");
      runtime.sharing = relay
        ? createSharing(runtime, relay, this.cloud)
        : undefined;
      if (runtime.journal.onlineSharing && runtime.frontDoor)
        runtime.sharing?.start();
    }
    log.info("local", "Instance bound", {
      profile: instance?.profileId ?? null,
      sharing: relay !== null,
    });
  }

  private requireInstance(): ActiveInstance {
    if (!this.instance) throw new AuthoredError("Main.errors.noInstance");
    return this.instance;
  }

  private find(id: string): LocalRuntime {
    const runtime = this.runtimes.get(id);
    if (!runtime) throw new AuthoredError("Main.local.notFound");
    return runtime;
  }

  private directory(runtime: LocalRuntime) {
    return join(this.root, runtime.journal.id);
  }

  /** Runs `fn` for this server: its log lines also reach the server's own log. */
  private forServer<T>(runtime: LocalRuntime, fn: () => T): T {
    return withServerLog(
      { runtimeId: runtime.journal.id, directory: this.directory(runtime) },
      fn,
    );
  }

  private save(runtime: LocalRuntime) {
    return saveJournal(this.directory(runtime), runtime.journal);
  }

  tenantOf(id: string): string {
    return this.find(id).journal.tenantId;
  }

  filesystem(id: string): LocalFilesystem {
    return new LocalFilesystem(this.directory(this.find(id)), this.fileOpener);
  }

  consoleState(id: string): LocalConsoleState {
    return consoleState(this.find(id).process);
  }

  settings(id: string): Promise<LocalServerSettings> {
    return readLocalSettings(this.directory(this.find(id)));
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
    const saved = await writeLocalSettings(this.directory(runtime), settings);
    this.forServer(runtime, () => {
      log.info("local", "Settings updated", {
        runtime: id,
        onlineMode: settings.onlineMode,
      });
    });
    return saved;
  }

  async setOnlineSharing(id: string, enabled: boolean): Promise<void> {
    const runtime = this.find(id);
    const sharing = runtime.sharing;
    if (!this.relay) throw new AuthoredError("Main.local.sharingNotOffered");
    if (!runtime.journal.serverId || !sharing)
      throw new AuthoredError("Main.local.finishInstallToShare");
    runtime.journal.onlineSharing = enabled;
    await this.save(runtime);
    this.forServer(runtime, () => {
      applySharingSwitch(runtime, sharing, enabled);
    });
  }

  accountChanged(signedIn: boolean) {
    for (const runtime of this.runtimes.values())
      this.forServer(runtime, () => {
        applyAccountChange(runtime, signedIn);
      });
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
    const { command, lifecycle } = parseConsoleInput(input);
    if (lifecycle) {
      this.requestControl(id, lifecycle);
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
    return localOptions(targets, this.allocatedRamMb());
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

  private stopScoped(runtime: LocalRuntime, reason: StopReason): Promise<void> {
    const id = runtime.journal.id;
    runtime.abort?.abort();
    const started = Date.now();
    log.info("local", "Stopping", {
      runtime: id,
      reason,
      running: runtime.process.snapshot().running,
    });
    endSharing(runtime);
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
    runtime: LocalRuntime,
    phase: LocalPhase,
    signal: AbortSignal,
  ) {
    signal.throwIfAborted();
    log.info("local", `Phase ${phase}`, { runtime: runtime.journal.id });
    runtime.journal.phase = phase;
    if (phase !== "downloading") runtime.progress = null;
    await this.save(runtime);
  }

  private preflight(ramMb: number, runtimeId?: string) {
    return preflight(
      this.root,
      ramMb,
      this.allocatedRamMb(runtimeId),
      runtimeId,
    );
  }

  private configure(runtime: LocalRuntime) {
    return configureServer({
      directory: this.directory(runtime),
      journal: runtime.journal,
      ports: this.ports,
      engineOrigin: this.requireInstance().apiOrigin,
      save: () => this.save(runtime),
    });
  }

  /** Paper never runs without its front door: the door opens first and closes when Paper exits. */
  private async startPaper(runtime: LocalRuntime, java: string) {
    const j = runtime.journal;
    if (j.minecraftPort === undefined || j.paperPort === undefined)
      throw new Error("Ports are not assigned");
    const frontDoor = await openFrontDoor({
      listenPort: j.minecraftPort,
      paperPort: j.paperPort,
    });
    runtime.frontDoor = frontDoor;
    const shut = () => {
      endSharing(runtime);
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

  private install(
    runtime: LocalRuntime,
    artifacts: RuntimeArtifacts,
    signal: AbortSignal,
  ): Promise<string> {
    return installServer({
      directory: this.directory(runtime),
      journal: runtime.journal,
      artifacts,
      javaDirectory: this.javaDirectory(artifacts),
      signal,
      setPhase: (phase) => this.phase(runtime, phase, signal),
      setProgress: (percent) => {
        runtime.progress = percent;
      },
    });
  }

  private async prepare(runtime: LocalRuntime, signal: AbortSignal) {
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
