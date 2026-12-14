/**
 * Online Sharing across two Theatron instances: two core engines (`THEATRON_CORE_DIR`, default
 * `../theatron`), each with its own database, signing key, issuer and Public Address domain, and two
 * relays (`RELAY_BIN`, or the container image `RELAY_IMAGE`), each trusting only its own engine.
 * Tokens come from each engine's `public-address-token` endpoint and go through the launcher's own
 * sharing code; switching instances goes through `LauncherHost` and real account clients. Paper,
 * Geyser and the players are fakes. A stands in for a hosted instance, B for a self-hosted one.
 *
 * Needs the relay, the core checkout's dependencies and Docker; without them the suite fails and
 * names what is missing.
 * `bun run test:conformance`; see docs/online-sharing-conformance.md.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { LauncherCommand } from "launcher/shared/ipc.ts";
import type { PluginReleaseDownload } from "launcher/shared/core/plugin-releases.ts";
import type { PublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import { endStoredSession } from "launcher/main/account/end-stored-session.ts";
import { LauncherClient } from "launcher/main/account/launcher-client.ts";
import { sessionStore } from "launcher/main/account/session-store.ts";
import { parseCommand } from "launcher/main/app/command.ts";
import { LauncherHost } from "launcher/main/app/launcher-host.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { discoverInstance } from "launcher/main/instance/discover-instance.ts";
import { relayEndpoint } from "launcher/main/instance/origins.ts";
import { InstanceProfiles } from "launcher/main/instance/instance-profiles.ts";
import { saveJournal } from "launcher/main/local-servers/local-journal.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { openFrontDoor } from "launcher/main/sharing/front-door.ts";
import { RelayLink, retryDelayMs } from "launcher/main/sharing/relay-link.ts";
import {
  claimsOf,
  CORE_DIR,
  coreEngineMissing,
  resign,
  postgresContainer,
  startCoreEngine,
  type CoreEngine,
} from "launcher-test/fixtures/core-engine.ts";
import { removeAll, RUN_ID } from "launcher-test/fixtures/owned-resources.ts";
import { plainSecret } from "launcher-test/fixtures/fake-instance.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { attachFrontDoor } from "launcher-test/fixtures/local-front-door.ts";
import { RELAY_TEST_CA } from "launcher-test/fixtures/fake-relay.ts";
import { minecraftClient } from "launcher-test/fixtures/minecraft-client.ts";
import { echoed, freePort } from "launcher-test/fixtures/net.ts";
import {
  bedrockPing,
  fakeGeyser,
  RAKNET_PING,
  playerHost,
  RELAY_BIN,
  RELAY_IMAGE,
  relayAvailable,
  relayPorts,
  relayProcess,
  until,
  type RelayPorts,
  type RelayProcess,
} from "launcher-test/fixtures/relay-process.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";
import { webSignIn } from "launcher-test/fixtures/web-sign-in.ts";

const RELAY_DIR =
  process.env.RELAY_DIR ?? resolve(import.meta.dirname, "../../relay");
/** The v1 token vectors every side is tested against, pinned in docs/online-sharing-conformance.md. */
const VECTORS_V1_SHA256 =
  "42cb67d11d278a81fe337c7e8b7525d2f04eb326108db89223db91f8544f6c18";

/** A journal's plugin release; never downloaded, since Paper is not started here. */
const SHARED_TARGET: PluginReleaseDownload = {
  targetId: "conformance-target",
  target: "paper-1.21.10",
  version: "0.0.0",
  channel: "release",
  featured: false,
  minecraftVersion: "1.21.10",
  requiredJavaVersion: 21,
  paperBuild: null,
  paperServerSha256: null,
  jarUrl: "https://example.invalid/plugin.jar",
  jarSha256: "0".repeat(64),
  jarSize: 0,
  certificationKind: "verified",
};

const OFFLINE_LOGIN = JSON.stringify({
  text: "This Theatron server isn't online right now.",
});

interface Instance {
  name: string;
  engine: CoreEngine;
  ports: RelayPorts;
  /** As the launcher saves it after discovery. */
  saved: ActiveInstance;
  javaServer: string;
  bedrockServer: string;
}

function missingPrerequisites(): string[] {
  const missing = coreEngineMissing();
  if (!relayAvailable(RELAY_IMAGE))
    missing.unshift(
      RELAY_IMAGE
        ? `the relay image ${RELAY_IMAGE} (docker build it in the relay repository)`
        : `the relay binary at ${RELAY_BIN} (run cargo build in the relay repository, or set RELAY_BIN or RELAY_IMAGE)`,
    );
  return missing;
}
const instances: Partial<Record<"a" | "b", Instance>> = {};
/** Both instances; only called once `beforeAll` has started them. */
function both(): { a: Instance; b: Instance } {
  const { a, b } = instances;
  if (!a || !b) throw new Error("The instances did not start");
  return { a, b };
}
const PLAYER_HOST = playerHost(RELAY_IMAGE);
let database: Awaited<ReturnType<typeof postgresContainer>> | undefined;
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function startInstance(
  name: "a" | "b",
  databaseUri: string,
): Promise<Instance> {
  const ports = await relayPorts(RELAY_IMAGE);
  const engine = await startCoreEngine({
    databaseUri,
    issuer: `conformance-instance-${name}`,
    baseDomain: `play.${name}.sharing.test`,
    relayEndpoint: `localhost:${String(ports.agent)}`,
    bedrockPort: ports.bedrock,
  });
  try {
    const discovered = await discoverInstance(engine.origin);
    if (!discovered.ok)
      throw new Error(
        `Discovery failed: ${JSON.stringify(discovered.problem)}`,
      );
    const { instance } = discovered;
    return {
      name,
      engine,
      ports,
      saved: {
        profileId: crypto.randomUUID(),
        instanceId: instance.instanceId,
        panelOrigin: instance.panelOrigin,
        apiOrigin: instance.apiOrigin,
        relayEndpoint:
          instance.capabilities.onlineSharing?.relayEndpoint ?? null,
        rootFingerprint: instance.trust?.rootFingerprint ?? null,
        plugin: instance.plugin,
      },
      javaServer: await engine.createServer(`Java ${name}`),
      bedrockServer: await engine.createServer(`Bedrock ${name}`, true),
    };
  } catch (error) {
    await engine.stop();
    throw error;
  }
}

/** The relay that runs: the binary and its checkout's commit, or the image and the commit it labels. */
function relayArtifact(): string {
  if (RELAY_IMAGE) {
    const inspect = spawnSync(
      "docker",
      [
        "image",
        "inspect",
        "-f",
        '{{.Id}} {{index .Config.Labels "org.opencontainers.image.revision"}}',
        RELAY_IMAGE,
      ],
      { encoding: "utf8" },
    ).stdout.trim();
    const [id, revision] = inspect.split(" ");
    return `image ${RELAY_IMAGE} (${id}), relay commit ${revision || "unknown"}`;
  }
  const commit = spawnSync("git", ["-C", RELAY_DIR, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).stdout.trim();
  return `binary ${RELAY_BIN}, relay commit ${commit || "unknown"}`;
}

/** The instance's relay on its published ports, trusting only its engine. */
async function relay(instance: Instance, limits?: Record<string, number>) {
  const running = await relayProcess({
    publicKeyPem: instance.engine.publicKeyPem,
    issuer: instance.engine.issuer,
    ports: instance.ports,
    limits,
    image: RELAY_IMAGE,
  });
  cleanup.push(() => running.close());
  return running;
}

/** The relay endpoint the launcher takes from the instance's discovery document. */
function endpointOf(instance: Instance) {
  const saved = instance.saved.relayEndpoint;
  if (!saved) throw new Error(`Instance ${instance.name} offers no relay`);
  return { ...relayEndpoint(saved), ca: RELAY_TEST_CA };
}

async function paper() {
  const fake = await fakePaper();
  const door = await openFrontDoor({
    listenPort: await freePort(),
    paperPort: fake.port,
  });
  cleanup.push(() => {
    door.close();
    fake.close();
  });
  return { paper: fake, door };
}

/** One computer sharing a server through `relayOf`'s relay with tokens from `token`. */
async function share(
  relayOf: Instance,
  token: () => Promise<PublicAddressTokenResponse>,
  options: {
    door?: Awaited<ReturnType<typeof paper>>;
    geyserPort?: number;
  } = {},
) {
  const local = options.door ?? (await paper());
  const link = new RelayLink({
    endpoint: endpointOf(relayOf),
    token,
    frontDoor: () => local.door,
    geyserPort: () => options.geyserPort,
    retryDelayMs: (attempt) => retryDelayMs(attempt, 100, 500),
  });
  cleanup.push(() => {
    link.stop();
  });
  link.start();
  return { ...local, link };
}

const friend = (instance: Instance, hostname: string, next: 1 | 2 = 2) => {
  const client = minecraftClient({
    port: instance.ports.minecraft,
    hostname,
    next,
    host: PLAYER_HOST,
  });
  cleanup.push(() => client.socket.destroy());
  return client;
};

/** Waits until the relay routes exactly `count` Public Addresses. */
async function routed(running: RelayProcess, count: number) {
  const deadline = Date.now() + 5000;
  while ((await running.metric("relay_public_addresses_active")) !== count) {
    if (Date.now() > deadline)
      throw new Error(`The relay never routed ${String(count)} addresses`);
    await new Promise((wake) => setTimeout(wake, 50));
  }
}

const addressOf = (link: RelayLink) => {
  if (link.state.kind !== "active") throw new Error("Not sharing");
  return link.state.address;
};

describe("Online Sharing across two instances", () => {
  beforeAll(async () => {
    const missing = missingPrerequisites();
    if (missing.length > 0)
      throw new Error(
        `Online Sharing conformance needs: ${missing.join("; ")}.`,
      );
    console.log(`Run: ${RUN_ID}\nRelay: ${relayArtifact()}`);
    database = await postgresContainer();
    const container = database;
    const [a, b] = await Promise.allSettled([
      startInstance("a", container.database("instance_a")),
      startInstance("b", container.database("instance_b")),
    ]);
    if (a.status === "fulfilled") instances.a = a.value;
    if (b.status === "fulfilled") instances.b = b.value;
    for (const started of [a, b])
      if (started.status === "rejected") throw started.reason;
  }, 300_000);

  afterAll(async () => {
    await Promise.allSettled(
      Object.values(instances).map((instance) => instance.engine.stop()),
    );
    database?.remove();
    removeAll();
  });

  test("engine, relay and launcher pin the same v1 token vectors", async () => {
    const digest = async (path: string) =>
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    expect(
      await Promise.all([
        digest(
          join(
            CORE_DIR,
            "packages/shared-types/src/__fixtures__/public-address-v1.json",
          ),
        ),
        digest(
          join(
            RELAY_DIR,
            "tests/fixtures/core/2026-11-18/public-address-v1.json",
          ),
        ),
        digest(
          resolve(
            import.meta.dirname,
            "fixtures/core/2026-11-18/public-address-v1.json",
          ),
        ),
      ]),
    ).toEqual([VECTORS_V1_SHA256, VECTORS_V1_SHA256, VECTORS_V1_SHA256]);
  });

  test("each instance publishes its own relay and signs with its own key, issuer and domain", async () => {
    const { a, b } = both();
    expect(a.saved.instanceId).not.toBe(b.saved.instanceId);
    expect(a.engine.publicKeyPem).not.toBe(b.engine.publicKeyPem);
    for (const instance of [a, b]) {
      expect(instance.saved.relayEndpoint).toBe(
        `localhost:${String(instance.ports.agent)}`,
      );
      const { token, address } = await instance.engine.publicAddressToken(
        instance.javaServer,
      );
      expect(claimsOf(token)).toMatchObject({
        type: "public-address",
        sub: instance.javaServer,
        tenantId: instance.engine.tenantId,
        address,
        iss: instance.engine.issuer,
        aud: "theatron-relay",
      });
      expect(address).toEndWith(`.${instance.engine.baseDomain}`);
    }
  });

  for (const name of ["a", "b"] as const) {
    describe(`instance ${name.toUpperCase()}`, () => {
      const instance = () => both()[name];
      const token =
        (serverId = instance().javaServer) =>
        () =>
          instance().engine.publicAddressToken(serverId);

      test("a Java friend joins through the Public Address", async () => {
        await relay(instance());
        const { paper: fake, link } = await share(instance(), token());
        await until(() => link.state.kind === "active");
        const address = addressOf(link);
        expect(address).toEndWith(`.play.${name}.sharing.test`);
        expect(link.state).toEqual({ kind: "active", address });

        const client = friend(instance(), address);
        expect(await echoed(client.socket, "in-game bytes")).toBe(
          "in-game bytes",
        );
        expect(fake.connections).toHaveLength(1);
        // Docker's port forwarding replaces the player's address with its own.
        if (RELAY_IMAGE)
          expect(isIP(fake.connections[0].source.address)).not.toBe(0);
        else expect(fake.connections[0].source.address).toBe("::1");
      });

      test("a Bedrock friend reaches Geyser through the Bedrock Relay Port", async () => {
        await relay(instance());
        const geyser = await fakeGeyser();
        cleanup.push(() => {
          geyser.close();
        });
        const { paper: fake, link } = await share(
          instance(),
          token(instance().bedrockServer),
          { geyserPort: geyser.port },
        );
        await until(() => link.state.kind === "active");
        expect(link.state).toMatchObject({
          kind: "active",
          bedrockPort: instance().ports.bedrock,
        });

        const reply = await bedrockPing(instance().ports.bedrock, PLAYER_HOST);

        expect(reply.toString("hex")).toBe(
          Buffer.concat([Buffer.from("geyser:"), RAKNET_PING]).toString("hex"),
        );
        expect(fake.connections).toHaveLength(0);
      });

      test("renewal asks the engine again and keeps the address past the first token's expiry", async () => {
        await relay(instance());
        let issued = 0;
        const { link } = await share(instance(), async () => {
          issued++;
          return await instance().engine.shortLivedToken(
            instance().javaServer,
            4,
          );
        });
        await until(() => link.state.kind === "active");
        const address = addressOf(link);
        const kinds = new Set<string>();
        const watch = setInterval(() => kinds.add(link.state.kind), 25);
        cleanup.push(() => {
          clearInterval(watch);
        });

        await new Promise((wake) => setTimeout(wake, 6000));

        expect(issued).toBeGreaterThanOrEqual(3);
        expect([...kinds]).toEqual(["active"]);
        const client = friend(instance(), address);
        expect(await echoed(client.socket, "renewed")).toBe("renewed");
      });

      test("an expired token keeps the friend in and shows new friends the server offline", async () => {
        await relay(instance());
        let issued = 0;
        const { link } = await share(instance(), async () => {
          if (issued++) throw new Error("Theatron unreachable");
          return await instance().engine.shortLivedToken(
            instance().javaServer,
            2,
          );
        });
        await until(() => link.state.kind === "active");
        const address = addressOf(link);
        const client = friend(instance(), address);
        await echoed(client.socket, "before");

        await until(() => link.state.kind === "reconnecting", 8000);

        expect(await echoed(client.socket, "after")).toBe("after");
        const status = friend(instance(), address, 1);
        expect(await status.reply).toContain("This Theatron server is offline");
      });

      test("a second computer sharing the same server takes the address over", async () => {
        await relay(instance());
        const first = await share(instance(), token());
        await until(() => first.link.state.kind === "active");

        const second = await share(instance(), token());

        await until(() => first.link.state.kind === "stopped");
        expect(first.link.state).toEqual({
          kind: "stopped",
          reason: "taken_over",
        });
        await until(() => second.link.state.kind === "active");
        const client = friend(instance(), addressOf(second.link));
        await echoed(client.socket, "joined");
        expect(second.paper.connections).toHaveLength(1);
        expect(first.paper.connections).toHaveLength(0);
      });

      test("sharing reconnects after a relay restart", async () => {
        const running = await relay(instance());
        const { link } = await share(instance(), token());
        await until(() => link.state.kind === "active");

        await running.stop();
        await until(() => link.state.kind === "reconnecting");
        await running.start();

        await until(() => link.state.kind === "active", 15_000);
        const client = friend(instance(), addressOf(link));
        expect(await echoed(client.socket, "back")).toBe("back");
      });

      test("connections over the per-IP rate are answered by the relay", async () => {
        await relay(instance(), { connections_per_minute: 2 });
        const { paper: fake, link } = await share(instance(), token());
        await until(() => link.state.kind === "active");
        const address = addressOf(link);
        for (const text of ["first", "second"])
          await echoed(friend(instance(), address).socket, text);

        const over = friend(instance(), address);

        expect(await over.reply).toBe(
          JSON.stringify({
            text: "You're connecting too fast. Wait a minute, then try again.",
          }),
        );
        expect(fake.connections).toHaveLength(2);
      });

      test("a relay shutdown drains: the agent reconnects, piped friends stay until the deadline", async () => {
        const running = await relay(instance());
        const { link } = await share(instance(), token());
        await until(() => link.state.kind === "active");
        const client = friend(instance(), addressOf(link));
        await echoed(client.socket, "before");

        running.terminate();

        await until(() => link.state.kind === "reconnecting");
        expect(await echoed(client.socket, "draining")).toBe("draining");
        const started = Date.now();
        await client.closed;
        expect(Date.now() - started).toBeLessThan(5000);
        await running.stop();
      });
    });
  }

  describe("across instances", () => {
    test("a token is refused by the other instance's relay", async () => {
      const { a, b } = both();
      await relay(a);
      await relay(b);

      const aAtB = await share(b, () =>
        a.engine.publicAddressToken(a.javaServer),
      );
      const bAtA = await share(a, () =>
        b.engine.publicAddressToken(b.javaServer),
      );

      await until(
        () =>
          aAtB.link.state.kind === "stopped" &&
          bAtA.link.state.kind === "stopped",
      );
      expect(aAtB.link.state).toEqual({ kind: "stopped", reason: "bad_token" });
      expect(bAtA.link.state).toEqual({ kind: "stopped", reason: "bad_token" });
    });

    test("a relay refuses its own issuer under the other engine's key, and its own key under the other issuer", async () => {
      const { a, b } = both();
      await relay(a);
      await relay(b);
      const cases = [
        // [relay, token claims from, signing engine, issuer]
        [a, a, b, a],
        [b, b, a, b],
        [a, a, a, b],
        [b, b, b, a],
      ] as const;
      const links = await Promise.all(
        cases.map(async ([at, from, key, issuer]) => {
          const { token, ...grant } = await from.engine.publicAddressToken(
            from.javaServer,
          );
          const forged = resign(token, key.engine.privateKeyPem, {
            iss: issuer.engine.issuer,
          });
          return (
            await share(at, () => Promise.resolve({ ...grant, token: forged }))
          ).link;
        }),
      );

      await until(() => links.every((link) => link.state.kind === "stopped"));
      for (const link of links)
        expect(link.state).toEqual({ kind: "stopped", reason: "bad_token" });
      // The same re-signing with the relay's own key and issuer is accepted.
      const { token, ...grant } = await a.engine.publicAddressToken(
        a.javaServer,
      );
      const control = await share(a, () =>
        Promise.resolve({
          ...grant,
          token: resign(token, a.engine.privateKeyPem, {
            iss: a.engine.issuer,
          }),
        }),
      );
      await until(() => control.link.state.kind === "active");
    });

    test("the relays share no routing table: an address routed by B is offline at A", async () => {
      const { a, b } = both();
      await relay(a);
      await relay(b);
      const { link } = await share(b, () =>
        b.engine.publicAddressToken(b.javaServer),
      );
      await until(() => link.state.kind === "active");
      const address = addressOf(link);

      expect(await friend(a, address).reply).toBe(OFFLINE_LOGIN);
      expect(await echoed(friend(b, address).socket, "at b")).toBe("at b");
    });

    test("one Paper shared on both instances keeps two independent sessions", async () => {
      const { a, b } = both();
      const relayA = await relay(a);
      const relayB = await relay(b);
      const local = await paper();
      const atA = await share(
        a,
        () => a.engine.publicAddressToken(a.javaServer),
        {
          door: local,
        },
      );
      const atB = await share(
        b,
        () => b.engine.publicAddressToken(b.javaServer),
        {
          door: local,
        },
      );
      await until(
        () =>
          atA.link.state.kind === "active" && atB.link.state.kind === "active",
      );
      const addressA = addressOf(atA.link);
      const addressB = addressOf(atB.link);
      expect(addressA).toEndWith(".play.a.sharing.test");
      expect(addressB).toEndWith(".play.b.sharing.test");
      await routed(relayA, 1);
      await routed(relayB, 1);
      const friendB = friend(b, addressB);
      await echoed(friendB.socket, "on b");

      const takeover = await share(a, () =>
        a.engine.publicAddressToken(a.javaServer),
      );
      await until(() => atA.link.state.kind === "stopped");
      await until(() => takeover.link.state.kind === "active");

      expect(atA.link.state).toEqual({ kind: "stopped", reason: "taken_over" });
      expect(atB.link.state).toEqual({ kind: "active", address: addressB });
      expect(await echoed(friendB.socket, "still on b")).toBe("still on b");
      expect(await echoed(friend(b, addressB).socket, "new on b")).toBe(
        "new on b",
      );
      expect(local.paper.connections).toHaveLength(2);
    });

    test("switching the active instance routes a server through its own instance's relay only", async () => {
      const { a, b } = both();
      const relayA = await relay(a);
      const relayB = await relay(b);
      const root = await mkdtemp(join(tmpdir(), "conformance-launcher-"));
      cleanup.push(() => rm(root, { recursive: true, force: true }));
      const servers = join(root, "local-servers");
      const journal = async (instance: Instance) => {
        const id = crypto.randomUUID();
        await mkdir(join(servers, id), { recursive: true });
        await saveJournal(join(servers, id), {
          v: 2,
          id,
          instance: {
            instanceId: instance.saved.instanceId,
            apiOrigin: instance.saved.apiOrigin,
            panelOrigin: instance.saved.panelOrigin,
            rootFingerprint: instance.saved.rootFingerprint,
          },
          bound: "admitted",
          tenantId: instance.engine.tenantId,
          serverId: instance.javaServer,
          name: `Server on ${instance.name}`,
          ramMb: 2048,
          target: SHARED_TARGET,
          eulaAcceptedAt: "2026-11-19T10:00:00.000Z",
          phase: "stopped",
          complete: true,
        });
        return id;
      };
      const onA = await journal(a);
      const onB = await journal(b);

      // The launcher's own composition, as main.ts builds it: saved profiles from each instance's
      // discovery document, one account client per profile signed in through the browser flow, and
      // local servers asking the active client for tokens.
      const profiles = new InstanceProfiles({ directory: root });
      await profiles.load();
      const profileOf = new Map<Instance, string>();
      for (const instance of [a, b]) {
        const found = await profiles.discover(instance.engine.origin);
        if (!found.ok) throw new Error(found.problem.code);
        profileOf.set(instance, (await profiles.save(found.instance)).id);
      }
      await profiles.select(profileOf.get(a) ?? null);
      const browsers = new Map(
        [a, b].map((instance) => {
          const browser = webSignIn(instance.engine.origin);
          browser.as(
            instance.engine.owner.email,
            instance.engine.owner.password,
          );
          return [instance.engine.origin, browser] as const;
        }),
      );
      const host = new LauncherHost({
        profiles,
        parseCommand,
        defaultInstance: null,
        endSession: (profile) =>
          endStoredSession(
            sessionStore(profiles.directoryOf(profile.id), plainSecret),
            profile.apiOrigin,
          ),
        createClient: (profile) =>
          new LauncherClient({
            config: {
              apiOrigin: profile.apiOrigin,
              panelOrigin: profile.panelOrigin,
            },
            store: sessionStore(profiles.directoryOf(profile.id), plainSecret),
            parseCommand,
            openExternal: () => Promise.resolve(),
            oauth: browsers.get(profile.apiOrigin)?.oauth,
          }),
      });
      await host.initialize();
      const local = new LocalServers({
        root: servers,
        cloud: host.runtimeCloud(),
        relayCa: RELAY_TEST_CA,
        secret: () => {
          throw new Error("No secrets needed");
        },
        legacyApiOrigin: null,
      });
      await local.initialize();
      await host.attachLocalServers(local);
      cleanup.push(() => local.shutdown());
      for (const id of [onA, onB])
        attachFrontDoor(local, id, (await paper()).door);
      const run = async (command: LauncherCommand) => {
        const result = await host.invoke(command);
        if (!result.ok) throw new Error(result.message);
        return result.state;
      };
      const sharedAt = (id: string) => {
        const state = local.views(null).find((row) => row.id === id)?.sharing;
        return state?.kind === "active" ? state.address : null;
      };

      await run({ kind: "loginBrowser" });
      await run({ kind: "setOnlineSharing", runtimeId: onA, enabled: true });
      await until(() => sharedAt(onA) !== null);
      expect(sharedAt(onA)).toEndWith(".play.a.sharing.test");
      await routed(relayA, 1);
      await routed(relayB, 0);
      expect(local.views(null).map((row) => row.id)).toEqual([onA]);

      await run({ kind: "setOnlineSharing", runtimeId: onA, enabled: false });
      await run({ kind: "selectProfile", profileId: profileOf.get(b) ?? "" });
      await run({ kind: "loginBrowser" });
      await run({ kind: "setOnlineSharing", runtimeId: onB, enabled: true });
      await until(() => sharedAt(onB) !== null);

      const addressB = sharedAt(onB) ?? "";
      expect(addressB).toEndWith(".play.b.sharing.test");
      await routed(relayA, 0);
      await routed(relayB, 1);
      expect(local.views(null).map((row) => row.id)).toEqual([onB]);
      expect(await rejection(local.setOnlineSharing(onA, true))).toBe(
        "Local server not found.",
      );
      expect(await friend(a, addressB).reply).toBe(OFFLINE_LOGIN);
      expect(await echoed(friend(b, addressB).socket, "via b")).toBe("via b");
    });
  });
});
