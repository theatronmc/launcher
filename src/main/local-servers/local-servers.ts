import { mkdir } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type {
  CreateLocalServer,
  LocalConsoleState,
  LocalNotice,
  LocalOptions,
  LocalPhase,
  LocalServerSettings,
  LocalServerView,
} from "launcher/shared/local-servers.ts";
import { SharingRefused } from "launcher/shared/sharing-refused.ts";
import {
  sameInstance,
  type ActiveInstance,
} from "launcher/main/instance/active-instance.ts";
import { discoveryProblemMessage } from "launcher/main/instance/discovery-problem.ts";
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
import type { WorkerHost } from "launcher/main/paper/worker-host.ts";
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
  backupV1Journal,
  exists,
  JOURNAL_FILE,
  journalInstance,
  loadJournals,
  saveJournal,
  UUID,
  type Journal,
} from "launcher/main/local-servers/local-journal.ts";
import { localOptions } from "launcher/main/local-servers/local-options.ts";
import {
  offeredReleases,
  pluginNotice,
  releaseProblem,
} from "launcher/main/local-servers/plugin-catalog.ts";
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

export interface LocalServersOptions {
  root: string;
  /** The active instance's client; every call for a server is checked against its own instance. */
  cloud: RuntimeCloud;
  secret: (path: string) => SecretFile;
  worker?: WorkerHost;
  fileOpener?: LocalFileOpener;
  /** A development CA for the relay's certificate; packaged builds never pass one. */
  relayCa?: string;
  /** The API origin earlier launchers were built for: the one that admitted their servers. */
  legacyApiOrigin?: string | null;
  now?: () => Date;
}

/**
 * One journal per creation request. No imported folders, customer tokens or renderer paths.
 *
 * Each server belongs to the instance that admitted it, recorded in its journal. It is listed and
 * controlled only while that instance is the active one, and takes its engine, link code check
 * and relay from it alone. A server from an earlier launcher names no instance: it is listed under
 * every instance with local control only, until the instance at the earlier build's API origin is
 * saved and it is bound there.
 */
export class LocalServers {
  private readonly runtimes = new Map<string, LocalRuntime>();
  private readonly ports = new PortAllocator();
  private closing = false;
  private startsHeld = false;
  private unreadableJournals = false;
  private saved: readonly ActiveInstance[] = [];
  private active: ActiveInstance | null = null;
  private notice: LocalNotice | null = null;
  private readonly root: string;
  private readonly cloud: RuntimeCloud;
  private readonly secret: (path: string) => SecretFile;
  private readonly worker: WorkerHost | undefined;
  private readonly fileOpener: LocalFileOpener | undefined;
  private readonly relayCa: string | undefined;
  private readonly legacyApiOrigin: string | null;
  private readonly now: () => Date;

  constructor(options: LocalServersOptions) {
    this.root = options.root;
    this.cloud = options.cloud;
    this.secret = options.secret;
    this.worker = options.worker;
    this.fileOpener = options.fileOpener;
    this.relayCa = options.relayCa;
    this.legacyApiOrigin = options.legacyApiOrigin ?? null;
    this.now = options.now ?? (() => new Date());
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
      process: new PaperProcess(this.worker, join(this.root, journal.id)),
      progress: null,
      message:
        journal.phase === "failed" ? t("Main.local.prepInterrupted") : null,
      linked: false,
    };
    this.rebuildSharing(runtime);
    return runtime;
  }

  private instanceOf(journal: Journal): ActiveInstance | undefined {
    const bound = journal.instance;
    return bound
      ? this.saved.find((instance) => sameInstance(instance, bound))
      : undefined;
  }

  private onActive(journal: Journal): boolean {
    return (
      !!journal.instance &&
      !!this.active &&
      sameInstance(journal.instance, this.active)
    );
  }

  private listed(runtime: LocalRuntime): boolean {
    return !runtime.journal.instance || this.onActive(runtime.journal);
  }

  private ownInstance(runtime: LocalRuntime): ActiveInstance {
    if (!runtime.journal.instance)
      throw new AuthoredError("Main.local.earlierServer");
    if (!this.active || !this.onActive(runtime.journal))
      throw new AuthoredError("Main.local.otherInstance");
    return this.active;
  }

  private cloudOf(runtime: LocalRuntime): RuntimeCloud {
    const cloud = this.cloud;
    const guarded = <
      K extends Exclude<keyof RuntimeCloud, "publicAddressToken">,
    >(
      key: K,
    ) =>
      (async (...args: Parameters<RuntimeCloud[K]>) => {
        this.ownInstance(runtime);
        return Reflect.apply(cloud[key], cloud, args) as ReturnType<
          RuntimeCloud[K]
        >;
      }) as RuntimeCloud[K];
    return {
      authorize: guarded("authorize"),
      admit: guarded("admit"),
      enrollment: guarded("enrollment"),
      link: guarded("link"),
      extensions: guarded("extensions"),
      publicAddressToken: async (tenantId, serverId) => {
        try {
          this.ownInstance(runtime);
        } catch {
          throw new SharingRefused("other_instance");
        }
        return cloud.publicAddressToken(tenantId, serverId);
      },
    };
  }

  private relayOf(runtime: LocalRuntime): RelayEndpoint | null {
    const endpoint = this.instanceOf(runtime.journal)?.relayEndpoint;
    if (!endpoint) return null;
    const { host, port } = relayEndpoint(endpoint);
    return { host, port, ca: this.relayCa };
  }

  private rebuildSharing(runtime: LocalRuntime): void {
    const relay = this.relayOf(runtime);
    const key = relay ? `${relay.host}:${String(relay.port)}` : undefined;
    if (key === runtime.sharingRelay) return;
    runtime.sharing?.stop("signed_out");
    runtime.sharingRelay = key;
    runtime.sharing = relay
      ? createSharing(runtime, relay, this.cloudOf(runtime))
      : undefined;
    if (runtime.journal.onlineSharing && runtime.frontDoor)
      runtime.sharing?.start();
  }

  private occupied(runtime: LocalRuntime): boolean {
    return (
      !!runtime.operation ||
      !!runtime.stopping ||
      runtime.process.snapshot().running
    );
  }

  busy(): boolean {
    return [...this.runtimes.values()].some((runtime) =>
      this.occupied(runtime),
    );
  }

  inUse(id: string): boolean {
    return this.occupied(this.find(id));
  }

  /**
   * The saved instances and the active profile, in whatever state it is: its servers are listed
   * and controllable even while it cannot be reached. A server in use keeps its profile active, so
   * another one is refused until it stops. Then binds an earlier launcher's servers if the instance
   * that admitted them is now saved.
   */
  async bindInstances(
    saved: readonly ActiveInstance[],
    activeProfileId: string | null,
  ): Promise<void> {
    const active =
      saved.find((instance) => instance.profileId === activeProfileId) ?? null;
    if (active?.profileId !== this.active?.profileId && this.busy())
      throw new AuthoredError("Main.errors.stopServersToSwitch");
    if (active?.profileId !== this.active?.profileId)
      log.info("local", "Active instance", {
        profile: active?.profileId ?? null,
      });
    this.saved = saved;
    this.active = active;
    await this.adoptEarlierServers();
    for (const runtime of this.runtimes.values()) this.rebuildSharing(runtime);
  }

  /**
   * An earlier launcher's servers were all admitted by the API origin it was built for. They are
   * bound to the one saved instance at that origin, never to another: the journal is copied aside
   * first, and nothing else in the server's folder changes. The plugin keeps its engine address and
   * enrollment.
   */
  private async adoptEarlierServers(): Promise<void> {
    const origin = this.legacyApiOrigin;
    if (!origin) return;
    const matches = this.saved.filter(
      (instance) => instance.apiOrigin === origin,
    );
    if (matches.length !== 1) return;
    const [instance] = matches as [ActiveInstance];
    let migrated = 0;
    for (const runtime of this.runtimes.values()) {
      const j = runtime.journal;
      if (j.instance) continue;
      try {
        await backupV1Journal(this.directory(runtime), this.now());
        j.v = 2;
        j.instance = journalInstance(instance);
        j.bound = "migrated";
        await this.save(runtime);
        migrated++;
        log.info("local", "Earlier server bound to its instance", {
          runtime: j.id,
          profile: instance.profileId,
        });
      } catch (error) {
        j.v = 1;
        delete j.instance;
        delete j.bound;
        log.warn("local", "Earlier server not bound; journal kept", {
          runtime: j.id,
          error,
        });
      }
    }
    if (migrated > 0) this.noteMigration(migrated, instance);
  }

  private noteMigration(count: number, instance: ActiveInstance): void {
    const host = new URL(instance.panelOrigin).host;
    this.notice = {
      host,
      count: (this.notice?.host === host ? this.notice.count : 0) + count,
    };
  }

  localNotice(): LocalNotice | null {
    return this.notice;
  }

  dismissNotice(): void {
    this.notice = null;
  }

  private find(id: string): LocalRuntime {
    const runtime = this.runtimes.get(id);
    if (!runtime || !this.listed(runtime))
      throw new AuthoredError("Main.local.notFound");
    return runtime;
  }

  bindingOf(id: string): "instance" | "earlier" {
    return this.find(id).journal.instance ? "instance" : "earlier";
  }

  /** How many servers belong to instances other than the active one. */
  elsewhere(): number {
    return [...this.runtimes.values()].filter(
      (runtime) => !this.listed(runtime),
    ).length;
  }

  boundTo(
    instance: Pick<ActiveInstance, "instanceId" | "apiOrigin">,
  ): string[] {
    return [...this.runtimes.values()]
      .filter(
        ({ journal }) =>
          journal.instance && sameInstance(journal.instance, instance),
      )
      .map(({ journal }) => journal.name);
  }

  /** Forgets the servers whose folder was deleted while they were stopped. */
  async forgetRemovedServers(): Promise<void> {
    for (const [id, runtime] of this.runtimes) {
      if (
        this.occupied(runtime) ||
        (await exists(join(this.directory(runtime), JOURNAL_FILE)))
      )
        continue;
      this.runtimes.delete(id);
      log.info("local", "Server folder removed; forgotten", { runtime: id });
    }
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
    if (!this.ownInstance(runtime).relayEndpoint)
      throw new AuthoredError("Main.local.sharingNotOffered");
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

  /**
   * The active instance's servers, only those of `tenantIds` when it is given, and every earlier
   * launcher's server. A server in use is always listed: it stays stoppable whatever the account
   * administers.
   */
  views(tenantIds: readonly string[] | null): LocalServerView[] {
    const lan = lanIPv4(networkInterfaces());
    return [...this.runtimes.values()]
      .filter(
        (runtime) =>
          this.listed(runtime) &&
          (!runtime.journal.instance ||
            tenantIds === null ||
            tenantIds.includes(runtime.journal.tenantId) ||
            this.occupied(runtime)),
      )
      .map((runtime) => {
        const j = runtime.journal;
        const paper = runtime.process.snapshot();
        return {
          id: j.id,
          earlier: !j.instance,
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
          pluginNotice: this.noticeOf(runtime),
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
    return localOptions(
      offeredReleases(this.active, targets),
      this.allocatedRamMb(),
    );
  }

  private assertOffered(
    instance: ActiveInstance,
    release: PluginReleaseDownload,
  ) {
    const problem = releaseProblem(instance, release);
    if (problem) throw AuthoredError.worded(discoveryProblemMessage(problem));
  }

  private noticeOf(runtime: LocalRuntime): string | null {
    const j = runtime.journal;
    if (!j.instance || !j.complete || !this.active || !this.onActive(j))
      return null;
    const notice = pluginNotice(this.active, j.target);
    if (!notice) return null;
    return notice.kind === "update-available"
      ? t("Main.local.pluginUpdateAvailable", {
          pluginVersion: notice.pluginVersion,
        })
      : t("Main.local.pluginNoLongerOffered");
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
        !this.onActive(j) ||
        j.requestedServerId !== input.serverId ||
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
    const instance = this.active;
    if (!instance) throw new AuthoredError("Main.errors.noInstance");
    this.assertOffered(instance, target);
    if (
      input.serverId &&
      Array.from(this.runtimes.values()).some(
        ({ journal }) =>
          this.onActive(journal) && journal.serverId === input.serverId,
      )
    )
      throw new AuthoredError("Main.errors.serverUnavailable");
    await this.preflight(input.ramMb, input.requestId);
    const journal: Journal = {
      v: 2,
      id: input.requestId,
      instance: journalInstance(instance),
      bound: "admitted",
      tenantId,
      requestedServerId: input.serverId,
      serverId: input.serverId ?? null,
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
    this.ownInstance(runtime);
    if (this.startsHeld) throw new AuthoredError("Main.errors.accountChanging");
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
    if (action === "restart" && !runtime.journal.instance)
      throw new AuthoredError("Main.local.earlierServer");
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

  holdStarts(held: boolean) {
    this.startsHeld = held;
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
      engineOrigin: this.ownInstance(runtime).apiOrigin,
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
    const cloud = this.cloudOf(runtime);
    if (!j.runtimeInstalled && !j.complete)
      this.assertOffered(this.ownInstance(runtime), j.target);
    await cloud.authorize(j.tenantId, j.complete);
    if (!j.serverId) {
      await this.phase(runtime, "admitting", signal);
      j.serverId = (
        await cloud.admit(j.tenantId, {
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
      await cloud.authorize(j.tenantId, j.complete);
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
      cloud,
      instance: () => this.ownInstance(runtime),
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
        await cloud.authorize(j.tenantId, j.complete);
        await this.configure(runtime);
        signal.throwIfAborted();
        await this.startPaper(runtime, java);
      },
    });
  }
}
