/**
 * The real relay binary, the launcher's relay link and front door, a fake Paper and fake Minecraft
 * clients; the contract fixture's test key stands in for the engine.
 * Build the relay in the `relay` repository first (`RELAY_BIN` points at another binary), then run
 * `bun run test:integration`. Without a binary the suite is skipped.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { createSign } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import vectors from "launcher-test/fixtures/core/2026-11-18/public-address-v1.json";
import { publicAddress } from "launcher/shared/core/public-address.ts";
import { openFrontDoor } from "launcher/main/sharing/front-door.ts";
import { RelayLink } from "launcher/main/sharing/relay-link.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { RELAY_TEST_CA } from "launcher-test/fixtures/fake-relay.ts";
import { minecraftClient } from "launcher-test/fixtures/minecraft-client.ts";
import { echoed, freePort } from "launcher-test/fixtures/net.ts";

const RELAY_BIN =
  process.env.RELAY_BIN ??
  resolve(import.meta.dirname, "../../relay/target/debug/theatron-relay");
const TLS = resolve(import.meta.dirname, "fixtures/relay-tls");
const SERVER_ID = vectors.addresses[1].serverId;
const ADDRESS = publicAddress(SERVER_ID, vectors.baseDomain);
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function sign(lifetimeSeconds: number, bedrockPort?: number): string {
  const iat = Math.floor(Date.now() / 1000);
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    type: "public-address",
    sub: SERVER_ID,
    tenantId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
    address: ADDRESS,
    iss: vectors.issuer,
    aud: vectors.audience,
    iat,
    exp: iat + lifetimeSeconds,
    ...(bedrockPort !== undefined ? { bedrockPort } : {}),
  })}`;
  return `${input}.${createSign("RSA-SHA256").update(input).sign(vectors.keys.privateKeyPem).toString("base64url")}`;
}

const grant = (lifetimeSeconds = 600, bedrockPort?: number) => ({
  token: sign(lifetimeSeconds, bedrockPort),
  address: ADDRESS,
  expiresAt: new Date(Date.now() + lifetimeSeconds * 1000).toISOString(),
  ...(bedrockPort !== undefined ? { bedrockPort } : {}),
});

/** The relay process on fixed ports, so a restart comes back where the agent looks for it. */
async function relay() {
  const directory = await mkdtemp(join(tmpdir(), "relay-system-"));
  const ports = {
    minecraft: await freePort("::1"),
    agent: await freePort(),
    ops: await freePort(),
    bedrock: await freePort("::1"),
  };
  const publicKey = join(directory, "engine.pub");
  await writeFile(publicKey, vectors.keys.publicKeyPem);
  const config = join(directory, "relay.toml");
  await writeFile(
    config,
    `drain_deadline_secs = 2

[listen]
minecraft = "[::1]:${String(ports.minecraft)}"
agent = "127.0.0.1:${String(ports.agent)}"
ops = "127.0.0.1:${String(ports.ops)}"
bedrock_ports = "${String(ports.bedrock)}-${String(ports.bedrock)}"

[tls]
cert = "${join(TLS, "cert.pem")}"
key = "${join(TLS, "key.pem")}"

[token]
public_key = "${publicKey}"
issuer = "${vectors.issuer}"
`,
  );
  let child: ChildProcess | null = null;
  const start = () =>
    new Promise<void>((ready, failed) => {
      const process = spawn(RELAY_BIN, [config], {
        stdio: ["ignore", "ignore", "pipe"],
      });
      child = process;
      let output = "";
      process.stderr.on("data", (data: Buffer) => {
        output += data.toString();
        if (output.includes("Listening")) ready();
      });
      process.once("exit", () => {
        failed(new Error(`Relay exited:\n${output}`));
      });
    });
  const stop = () =>
    new Promise<void>((done) => {
      if (child?.exitCode !== null) {
        done();
        return;
      }
      child.once("exit", () => {
        done();
      });
      child.kill("SIGTERM");
    });
  await start();
  cleanup.push(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  return { ports, start, stop };
}

async function host(
  relayPort: number,
  token: () => ReturnType<typeof grant> = () => grant(),
  geyserPort?: number,
) {
  const paper = await fakePaper();
  const listenPort = await freePort();
  const door = await openFrontDoor({ listenPort, paperPort: paper.port });
  const link = new RelayLink({
    endpoint: { host: "localhost", port: relayPort, ca: RELAY_TEST_CA },
    token: () =>
      new Promise<ReturnType<typeof grant>>((resolve) => {
        resolve(token());
      }),
    frontDoor: () => door,
    geyserPort: () => geyserPort,
    retry: { firstMs: 100, maxMs: 500 },
  });
  cleanup.push(() => {
    link.stop();
    door.close();
    paper.close();
  });
  return { paper, listenPort, link };
}

async function until(ready: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

const friend = (port: number, next: 1 | 2 = 2) =>
  minecraftClient({ port, hostname: ADDRESS, next, host: "::1" });

/** Geyser as the bridge sees it: a loopback UDP socket that answers every datagram with a prefix. */
async function fakeGeyser() {
  const udp = createSocket("udp4");
  udp.on("message", (datagram, from) => {
    udp.send(
      Buffer.concat([Buffer.from("geyser:"), datagram]),
      from.port,
      from.address,
    );
  });
  await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
  cleanup.push(() => udp.close());
  return udp.address().port;
}

/** A RakNet unconnected ping: the only kind of datagram that may open a Bedrock flow. */
const RAKNET_PING = Buffer.concat([
  Buffer.from([0x01]),
  Buffer.alloc(8),
  Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex"),
  Buffer.alloc(8),
]);

describe.skipIf(!existsSync(RELAY_BIN))("Online Sharing, end to end", () => {
  test("a Bedrock friend reaches Geyser through the Bedrock Relay Port", async () => {
    const { ports } = await relay();
    const geyser = await fakeGeyser();
    const { paper, link } = await host(
      ports.agent,
      () => grant(600, ports.bedrock),
      geyser,
    );
    link.start();
    await until(() => link.state.kind === "active");
    expect(link.state).toEqual({
      kind: "active",
      address: ADDRESS,
      bedrockPort: ports.bedrock,
    });

    const client = createSocket("udp6");
    // Never closed: in Bun 1.2.13, closing this socket at teardown segfaults the test process
    // (not reproducible in isolation). Unref lets the process exit with it open.
    client.unref();
    const reply = new Promise<Buffer>((resolve) =>
      client.once("message", resolve),
    );
    client.send(RAKNET_PING, ports.bedrock, "::1");

    expect((await reply).toString("hex")).toBe(
      Buffer.concat([Buffer.from("geyser:"), RAKNET_PING]).toString("hex"),
    );
    expect(paper.connections).toHaveLength(0);
  });

  test("a friend joins through the Public Address and Paper sees the friend's address", async () => {
    const { ports } = await relay();
    const { paper, link } = await host(ports.agent);
    link.start();
    await until(() => link.state.kind === "active");
    expect(link.state).toEqual({ kind: "active", address: ADDRESS });

    const client = friend(ports.minecraft);
    cleanup.push(() => client.socket.destroy());

    expect(await echoed(client.socket, "in-game bytes")).toBe("in-game bytes");
    expect(paper.connections).toHaveLength(1);
    expect(paper.connections[0].source.address).toBe("::1");
  });

  test("the host still joins locally, seen as 127.0.0.1", async () => {
    const { ports } = await relay();
    const { paper, listenPort, link } = await host(ports.agent);
    link.start();
    await until(() => link.state.kind === "active");

    const local = connect(listenPort, "127.0.0.1");
    cleanup.push(() => local.destroy());

    expect(await echoed(local, "host")).toBe("host");
    expect(paper.connections[0].source.address).toBe("127.0.0.1");
  });

  test("switching off disconnects the relayed friend, not the host", async () => {
    const { ports } = await relay();
    const { listenPort, link } = await host(ports.agent);
    link.start();
    await until(() => link.state.kind === "active");
    const client = friend(ports.minecraft);
    await echoed(client.socket, "friend");
    const local = connect(listenPort, "127.0.0.1");
    cleanup.push(() => local.destroy());
    await echoed(local, "host");

    link.stop();

    await client.closed;
    expect(await echoed(local, "still here")).toBe("still here");
    const late = friend(ports.minecraft);
    expect(await late.reply).toBe(
      JSON.stringify({ text: "This Theatron server isn't online right now." }),
    );
  });

  test("a token lapse keeps the friend in and shows new friends the server offline", async () => {
    const { ports } = await relay();
    let issued = 0;
    const { link } = await host(ports.agent, () => {
      if (issued++) throw new Error("Theatron unreachable");
      return grant(2);
    });
    link.start();
    await until(() => link.state.kind === "active");
    const client = friend(ports.minecraft);
    cleanup.push(() => client.socket.destroy());
    await echoed(client.socket, "before");

    await until(() => link.state.kind === "reconnecting", 8000);

    expect(await echoed(client.socket, "after")).toBe("after");
    const status = friend(ports.minecraft, 1);
    expect(await status.reply).toContain("This Theatron server is offline");
  });

  test("a second computer sharing the same server takes the address over", async () => {
    const { ports } = await relay();
    const first = await host(ports.agent);
    first.link.start();
    await until(() => first.link.state.kind === "active");
    const second = await host(ports.agent);

    second.link.start();

    await until(() => first.link.state.kind === "stopped");
    expect(first.link.state).toEqual({ kind: "stopped", reason: "taken_over" });
    await until(() => second.link.state.kind === "active");
    const client = friend(ports.minecraft);
    cleanup.push(() => client.socket.destroy());
    await echoed(client.socket, "joined");
    expect(second.paper.connections).toHaveLength(1);
    expect(first.paper.connections).toHaveLength(0);
  });

  test("sharing reconnects after a relay restart", async () => {
    const running = await relay();
    const { link } = await host(running.ports.agent);
    link.start();
    await until(() => link.state.kind === "active");

    await running.stop();
    await until(() => link.state.kind === "reconnecting");
    await running.start();

    await until(() => link.state.kind === "active", 15_000);
    const client = friend(running.ports.minecraft);
    cleanup.push(() => client.socket.destroy());
    expect(await echoed(client.socket, "back")).toBe("back");
  });
});
