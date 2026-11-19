/**
 * Online Sharing across two Theatron instances: two core engines (`THEATRON_CORE_DIR`, default
 * `../theatron`), each with its own database, signing key, issuer and Public Address domain, and two
 * relay processes (`RELAY_BIN`), each trusting only its own engine. Tokens come from each engine's
 * `public-address-token` endpoint and go through the launcher's own sharing code; Paper, Geyser and
 * the players are fakes. A stands in for a hosted instance, B for a self-hosted one.
 *
 * Needs the relay built, the core checkout's dependencies installed and Docker. Without them the
 * suite is skipped. `bun run test:conformance`; see docs/online-sharing-conformance.md.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import type { ActiveInstance } from "launcher/main/instance/active-instance.ts";
import { discoverInstance } from "launcher/main/instance/discover-instance.ts";
import { relayEndpoint } from "launcher/main/instance/origins.ts";
import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { saveJournal } from "launcher/main/local-servers/local-journal.ts";
import type { LocalRuntime } from "launcher/main/local-servers/local-runtime.ts";
import { LocalServers } from "launcher/main/local-servers/local-servers.ts";
import { openFrontDoor } from "launcher/main/sharing/front-door.ts";
import { RelayLink } from "launcher/main/sharing/relay-link.ts";
import {
  CORE_DIR,
  coreEngineAvailable,
  postgresContainer,
  startCoreEngine,
  type CoreEngine,
} from "launcher-test/fixtures/core-engine.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { RELAY_TEST_CA } from "launcher-test/fixtures/fake-relay.ts";
import { minecraftClient } from "launcher-test/fixtures/minecraft-client.ts";
import { echoed, freePort } from "launcher-test/fixtures/net.ts";
import {
  bedrockPing,
  fakeGeyser,
  RAKNET_PING,
  RELAY_BIN,
  relayPorts,
  relayProcess,
  until,
  type RelayPorts,
  type RelayProcess,
} from "launcher-test/fixtures/relay-process.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const RELAY_DIR =
  process.env.RELAY_DIR ?? resolve(import.meta.dirname, "../../relay");
/** The v1 token vectors every side is tested against, pinned in docs/online-sharing-conformance.md. */
const VECTORS_V1_SHA256 =
  "42cb67d11d278a81fe337c7e8b7525d2f04eb326108db89223db91f8544f6c18";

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

const enabled = existsSync(RELAY_BIN) && coreEngineAvailable();
const instances: Record<"a" | "b", Instance> = {} as never;
let database: Awaited<ReturnType<typeof postgresContainer>> | undefined;
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function startInstance(
  name: "a" | "b",
  databaseUri: string,
): Promise<Instance> {
  const ports = await relayPorts();
  const engine = await startCoreEngine({
    databaseUri,
    issuer: `conformance-instance-${name}`,
    baseDomain: `play.${name}.sharing.test`,
    relayEndpoint: `localhost:${String(ports.agent)}`,
    bedrockPort: ports.bedrock,
  });
  const discovered = await discoverInstance(engine.origin);
  if (!discovered.ok)
    throw new Error(`Discovery failed: ${JSON.stringify(discovered.problem)}`);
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
      relayEndpoint: instance.capabilities.onlineSharing?.relayEndpoint ?? null,
      rootFingerprint: instance.trust?.rootFingerprint ?? null,
      plugin: instance.plugin,
    },
    javaServer: await engine.createServer(`Java ${name}`),
    bedrockServer: await engine.createServer(`Bedrock ${name}`, true),
  };
}

/** The instance's relay on its published ports, trusting only its engine. */
async function relay(instance: Instance, limits?: Record<string, number>) {
  const running = await relayProcess({
    publicKeyPem: instance.engine.publicKeyPem,
    issuer: instance.engine.issuer,
    ports: instance.ports,
    limits,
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
    retry: { firstMs: 100, maxMs: 500 },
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
    host: "::1",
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

describe.skipIf(!enabled)("Online Sharing across two instances", () => {
  beforeAll(async () => {
    database = await postgresContainer();
    const container = database;
    const [a, b] = await Promise.all([
      startInstance("a", container.database("instance_a")),
      startInstance("b", container.database("instance_b")),
    ]);
    instances.a = a;
    instances.b = b;
  }, 300_000);

  afterAll(async () => {
    await Promise.all(
      Object.values(instances).map((instance) => instance.engine.stop()),
    );
    database?.remove();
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

  test("each instance publishes its own relay and signs with its own issuer and domain", () => {
    const { a, b } = instances;
    expect(a.saved.relayEndpoint).toBe(`localhost:${String(a.ports.agent)}`);
    expect(b.saved.relayEndpoint).toBe(`localhost:${String(b.ports.agent)}`);
    expect(a.saved.instanceId).not.toBe(b.saved.instanceId);
    expect(a.engine.publicKeyPem).not.toBe(b.engine.publicKeyPem);
  });

  for (const name of ["a", "b"] as const) {
    describe(`instance ${name.toUpperCase()}`, () => {
      const instance = () => instances[name];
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
        expect(fake.connections[0].source.address).toBe("::1");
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

        const reply = await bedrockPing(instance().ports.bedrock);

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
      const { a, b } = instances;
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

    test("an address under one instance's domain is offline at the other's relay", async () => {
      const { a, b } = instances;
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
      const { a, b } = instances;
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
      const { a, b } = instances;
      const relayA = await relay(a);
      const relayB = await relay(b);
      const root = await mkdtemp(join(tmpdir(), "conformance-servers-"));
      cleanup.push(() => rm(root, { recursive: true, force: true }));
      const journal = async (instance: Instance) => {
        const id = crypto.randomUUID();
        await mkdir(join(root, id));
        await saveJournal(join(root, id), {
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
          target: { targetId: "t" } as never,
          eulaAcceptedAt: "2026-11-19T10:00:00.000Z",
          phase: "stopped",
          complete: true,
        });
        return id;
      };
      const onA = await journal(a);
      const onB = await journal(b);
      // The launcher's account client follows the active instance; so does this one.
      let active = a;
      const refuse = () => Promise.reject(new Error("Not used"));
      const cloud: RuntimeCloud = {
        authorize: refuse,
        admit: refuse,
        enrollment: refuse,
        extensions: refuse,
        link: refuse,
        publicAddressToken: (tenantId, serverId) =>
          active.engine.publicAddressToken(serverId, tenantId),
      };
      const local = new LocalServers({
        root,
        cloud,
        relayCa: RELAY_TEST_CA,
        secret: () => {
          throw new Error("No secrets needed");
        },
        legacyApiOrigin: null,
      });
      await local.initialize();
      cleanup.push(() => local.shutdown());
      // The front door a running Paper would have opened: Paper itself is out of scope here.
      const runtimes = (
        local as unknown as { runtimes: Map<string, LocalRuntime> }
      ).runtimes;
      for (const id of [onA, onB]) {
        const runtime = runtimes.get(id);
        if (!runtime) throw new Error("Server not loaded");
        runtime.frontDoor = (await paper()).door;
      }
      const sharing = (id: string) =>
        local.views(null).find((row) => row.id === id)?.sharing;
      const sharedAt = (id: string) => {
        const state = sharing(id);
        return state?.kind === "active" ? state.address : null;
      };

      await local.bindInstances([a.saved, b.saved], a.saved.profileId);
      await local.setOnlineSharing(onA, true);
      await until(() => sharing(onA)?.kind === "active");
      expect(sharedAt(onA)).toEndWith(".play.a.sharing.test");
      await routed(relayA, 1);
      await routed(relayB, 0);
      expect(local.views(null).map((row) => row.id)).toEqual([onA]);

      await local.setOnlineSharing(onA, false);
      active = b;
      await local.bindInstances([a.saved, b.saved], b.saved.profileId);
      await local.setOnlineSharing(onB, true);
      await until(() => sharing(onB)?.kind === "active");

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

if (!enabled)
  console.log(
    `Online Sharing conformance skipped: needs ${RELAY_BIN}, a core checkout with dependencies at ${CORE_DIR}, and Docker.`,
  );
