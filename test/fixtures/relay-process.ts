import { spawn, type ChildProcess } from "node:child_process";
import { createSocket } from "node:dgram";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort } from "launcher-test/fixtures/net.ts";

export const RELAY_BIN =
  process.env.RELAY_BIN ??
  resolve(import.meta.dirname, "../../../relay/target/debug/theatron-relay");
const TLS = resolve(import.meta.dirname, "relay-tls");

export interface RelayPorts {
  minecraft: number;
  agent: number;
  ops: number;
  bedrock: number;
}

async function freeUdpPort(): Promise<number> {
  const socket = createSocket("udp6");
  await new Promise<void>((bound) => socket.bind(0, "::1", bound));
  const { port } = socket.address();
  await new Promise<void>((closed) => socket.close(closed));
  return port;
}

export async function relayPorts(): Promise<RelayPorts> {
  return {
    minecraft: await freePort("::1"),
    agent: await freePort(),
    ops: await freePort(),
    bedrock: await freeUdpPort(),
  };
}

export interface RelayProcess {
  ports: RelayPorts;
  start(): Promise<void>;
  /** SIGTERM, resolved once the process has exited. */
  stop(): Promise<void>;
  /** SIGTERM without waiting: the relay drains. */
  terminate(): void;
  /** The `/metrics` value of a sample without labels, 0 when absent. */
  metric(name: string): Promise<number>;
  close(): Promise<void>;
}

/**
 * The relay binary on fixed ports, so a restart comes back where the agent looks for it, trusting
 * one engine key and issuer. `limits` lands in `[limits]` as written.
 */
export async function relayProcess(options: {
  publicKeyPem: string;
  issuer: string;
  ports?: RelayPorts;
  limits?: Record<string, number>;
}): Promise<RelayProcess> {
  const ports = options.ports ?? (await relayPorts());
  const directory = await mkdtemp(join(tmpdir(), "relay-process-"));
  const publicKey = join(directory, "engine.pub");
  await writeFile(publicKey, options.publicKeyPem);
  const config = join(directory, "relay.toml");
  const limits = Object.entries(options.limits ?? {})
    .map(([key, value]) => `${key} = ${String(value)}`)
    .join("\n");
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
issuer = "${options.issuer}"

[limits]
${limits}
`,
  );
  let child: ChildProcess | null = null;
  const running = () => child !== null && child.exitCode === null;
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
      if (!child || !running()) {
        done();
        return;
      }
      child.once("exit", () => {
        done();
      });
      child.kill("SIGTERM");
    });
  await start();
  return {
    ports,
    start,
    stop,
    terminate() {
      if (running()) child?.kill("SIGTERM");
    },
    async metric(name) {
      const text = await (
        await fetch(`http://127.0.0.1:${String(ports.ops)}/metrics`)
      ).text();
      const line = text
        .split("\n")
        .find((row) => row.startsWith(`${name} `));
      return line ? Number(line.split(" ")[1]) : 0;
    },
    async close() {
      await stop();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

/** Geyser as the bridge sees it: a loopback UDP socket that answers every datagram with a prefix. */
export async function fakeGeyser() {
  const udp = createSocket("udp4");
  udp.on("message", (datagram, from) => {
    udp.send(
      Buffer.concat([Buffer.from("geyser:"), datagram]),
      from.port,
      from.address,
    );
  });
  await new Promise<void>((bound) => udp.bind(0, "127.0.0.1", bound));
  return {
    port: udp.address().port,
    close: () => {
      udp.close();
    },
  };
}

/** A RakNet unconnected ping: the only kind of datagram that may open a Bedrock flow. */
export const RAKNET_PING = Buffer.concat([
  Buffer.from([0x01]),
  Buffer.alloc(8),
  Buffer.from("00ffff00fefefefefdfdfdfd12345678", "hex"),
  Buffer.alloc(8),
]);

/** Sends a RakNet ping to the relay's Bedrock port and resolves with the first answer. */
export function bedrockPing(port: number): Promise<Buffer> {
  const client = createSocket("udp6");
  // Never closed: in Bun 1.2.13, closing this socket at teardown segfaults the test process
  // (not reproducible in isolation). Unref lets the process exit with it open.
  client.unref();
  const reply = new Promise<Buffer>((answered) =>
    client.once("message", answered),
  );
  client.send(RAKNET_PING, port, "::1");
  return reply;
}

export async function until(ready: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((wake) => setTimeout(wake, 25));
  }
}
