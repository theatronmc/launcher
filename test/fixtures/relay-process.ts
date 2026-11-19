import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createSocket } from "node:dgram";
import { existsSync } from "node:fs";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { freePort } from "launcher-test/fixtures/net.ts";
import { owned, RUN_LABEL } from "launcher-test/fixtures/owned-resources.ts";

export const RELAY_BIN =
  process.env.RELAY_BIN ??
  resolve(import.meta.dirname, "../../../relay/target/debug/theatron-relay");
/** A relay container image (tag or ID), as the relay's Dockerfile builds it. */
export const RELAY_IMAGE = process.env.RELAY_IMAGE?.trim() ? process.env.RELAY_IMAGE : undefined;
const TLS = resolve(import.meta.dirname, "relay-tls");

/** The binary or, with `image`, the container image is there to run. */
export function relayAvailable(image?: string): boolean {
  return image
    ? spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" })
        .status === 0
    : existsSync(RELAY_BIN);
}

/** Where players reach the relay: loopback IPv6 for the binary, IPv4 for ports Docker publishes. */
export const playerHost = (image?: string) => (image ? "127.0.0.1" : "::1");

export interface RelayPorts {
  minecraft: number;
  agent: number;
  ops: number;
  bedrock: number;
}

async function freeUdpPort(host: string): Promise<number> {
  const socket = createSocket(host.includes(":") ? "udp6" : "udp4");
  await new Promise<void>((bound) => socket.bind(0, host, bound));
  const { port } = socket.address();
  await new Promise<void>((closed) => socket.close(closed));
  return port;
}

export async function relayPorts(image?: string): Promise<RelayPorts> {
  const host = playerHost(image);
  return {
    minecraft: await freePort(host),
    agent: await freePort(),
    ops: await freePort(),
    bedrock: await freeUdpPort(host),
  };
}

export interface RelayProcess {
  ports: RelayPorts;
  start(): Promise<void>;
  /** SIGTERM, resolved once the relay has exited. */
  stop(): Promise<void>;
  /** SIGTERM without waiting: the relay drains. */
  terminate(): void;
  /** The `/metrics` value of a sample without labels, 0 when absent. */
  metric(name: string): Promise<number>;
  close(): Promise<void>;
}

interface Runner {
  start(): Promise<void>;
  stop(): Promise<void>;
  terminate(): void;
}

function binaryRunner(config: string): Runner {
  let child: ChildProcess | null = null;
  let release = () => undefined as unknown;
  const running = () => child !== null && child.exitCode === null;
  return {
    start: () =>
      new Promise<void>((ready, failed) => {
        const process = spawn(RELAY_BIN, [config], {
          stdio: ["ignore", "ignore", "pipe"],
        });
        child = process;
        release = owned.pid(process.pid);
        let output = "";
        process.stderr.on("data", (data: Buffer) => {
          output += data.toString();
          if (output.includes("Listening")) ready();
        });
        process.once("exit", () => {
          release();
          failed(new Error(`Relay exited:\n${output}`));
        });
      }),
    stop: () =>
      new Promise<void>((done) => {
        if (!child || !running()) {
          done();
          return;
        }
        child.once("exit", () => {
          done();
        });
        child.kill("SIGTERM");
      }),
    terminate() {
      if (running()) child?.kill("SIGTERM");
    },
  };
}

/** The image with the same config, ports published on loopback under the same numbers. */
function imageRunner(
  image: string,
  directory: string,
  ports: RelayPorts,
): Runner {
  const name = `theatron-conformance-relay-${randomBytes(4).toString("hex")}`;
  const docker = (...args: string[]) =>
    spawnSync("docker", args, { encoding: "utf8" });
  let remove: (() => void) | null = null;
  const publish = (port: number, protocol = "tcp") => [
    "-p",
    `127.0.0.1:${String(port)}:${String(port)}/${protocol}`,
  ];
  return {
    async start() {
      remove?.();
      remove = null;
      remove = await owned.start(name, [
        "--label",
        "com.theatronmc.conformance=online-sharing",
        "--label",
        RUN_LABEL,
        "-v",
        `${directory}:/etc/theatron-relay:ro`,
        "-v",
        `${TLS}:/etc/theatron-relay-tls:ro`,
        ...publish(ports.minecraft),
        ...publish(ports.agent),
        ...publish(ports.ops),
        ...publish(ports.bedrock, "udp"),
        image,
        "/etc/theatron-relay/relay.toml",
      ]);
      try {
        const deadline = Date.now() + 30_000;
        for (;;) {
          const logs = docker("logs", name);
          if (`${logs.stdout}${logs.stderr}`.includes("Listening")) return;
          if (
            docker("inspect", "-f", "{{.State.Running}}", name).stdout.trim() !==
            "true"
          )
            throw new Error(`Relay exited:\n${logs.stdout}${logs.stderr}`);
          if (Date.now() > deadline) throw new Error("The relay did not start");
          await new Promise((wake) => setTimeout(wake, 100));
        }
      } catch (error) {
        remove();
        remove = null;
        throw error;
      }
    },
    async stop() {
      if (!remove) return;
      docker("kill", "--signal", "TERM", name);
      await new Promise<void>((exited) => {
        spawn("docker", ["wait", name], { stdio: "ignore" }).once(
          "exit",
          () => {
            exited();
          },
        );
      });
      remove();
      remove = null;
    },
    terminate() {
      if (remove) docker("kill", "--signal", "TERM", name);
    },
  };
}

/**
 * The relay on fixed ports, so a restart comes back where the agent looks for it, trusting one
 * engine key and issuer: the binary at `RELAY_BIN`, or the container `image`. `limits` lands in
 * `[limits]` as written.
 */
export async function relayProcess(options: {
  publicKeyPem: string;
  issuer: string;
  ports?: RelayPorts;
  limits?: Record<string, number>;
  image?: string;
}): Promise<RelayProcess> {
  const { image } = options;
  const ports = options.ports ?? (await relayPorts(image));
  const directory = await mkdtemp(join(tmpdir(), "relay-process-"));
  const removeDirectory = owned.directory(directory);
  try {
    return await startRelay(options, ports, directory, image, removeDirectory);
  } catch (error) {
    removeDirectory();
    throw error;
  }
}

async function startRelay(
  options: { publicKeyPem: string; issuer: string; limits?: Record<string, number> },
  ports: RelayPorts,
  directory: string,
  image: string | undefined,
  removeDirectory: () => void,
): Promise<RelayProcess> {
  // The directory holds the engine's public key and the relay config, nothing secret. The image
  // runs as a non-root user that must be able to read it through the bind mount.
  await chmod(directory, 0o755);
  await writeFile(join(directory, "engine.pub"), options.publicKeyPem, {
    mode: 0o644,
  });
  const at = (path: string) =>
    image ? `/etc/theatron-relay/${path}` : join(directory, path);
  const tls = (file: string) =>
    image ? `/etc/theatron-relay-tls/${file}` : join(TLS, file);
  const host = image ? "0.0.0.0" : "[::1]";
  const local = image ? "0.0.0.0" : "127.0.0.1";
  const limits = Object.entries(options.limits ?? {})
    .map(([key, value]) => `${key} = ${String(value)}`)
    .join("\n");
  await writeFile(
    join(directory, "relay.toml"),
    `drain_deadline_secs = 2

[listen]
minecraft = "${host}:${String(ports.minecraft)}"
agent = "${local}:${String(ports.agent)}"
ops = "${local}:${String(ports.ops)}"
bedrock_ports = "${String(ports.bedrock)}-${String(ports.bedrock)}"

[tls]
cert = "${tls("cert.pem")}"
key = "${tls("key.pem")}"

[token]
public_key = "${at("engine.pub")}"
issuer = "${options.issuer}"

[limits]
${limits}
`,
    { mode: 0o644 },
  );
  const runner = image
    ? imageRunner(image, directory, ports)
    : binaryRunner(join(directory, "relay.toml"));
  await runner.start();
  return {
    ports,
    start: () => runner.start(),
    stop: () => runner.stop(),
    terminate: () => {
      runner.terminate();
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
      await runner.stop();
      removeDirectory();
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
export function bedrockPing(
  port: number,
  host = "::1",
  timeoutMs = 5000,
): Promise<Buffer> {
  const client = createSocket(host.includes(":") ? "udp6" : "udp4");
  // Never closed: in Bun 1.2.13, closing this socket at teardown segfaults the test process
  // (not reproducible in isolation). Unref lets the process exit with it open.
  client.unref();
  const reply = new Promise<Buffer>((answered, failed) => {
    const timer = setTimeout(() => {
      failed(new Error("No Bedrock answer"));
    }, timeoutMs);
    client.once("message", (message) => {
      clearTimeout(timer);
      answered(message);
    });
  });
  client.send(RAKNET_PING, port, host);
  return reply;
}

export async function until(ready: () => boolean, ms = 10_000) {
  const deadline = Date.now() + ms;
  while (!ready()) {
    if (Date.now() > deadline) throw new Error("Timed out");
    await new Promise((wake) => setTimeout(wake, 25));
  }
}
