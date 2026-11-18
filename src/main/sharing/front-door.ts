import { createConnection, createServer, isIPv4 } from "node:net";
import type { Duplex } from "node:stream";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";
import { log } from "launcher/main/platform/logger.ts";

export interface ClientAddress {
  address: string;
  port: number;
}

/**
 * The local entrance of a Launcher-managed Server: it owns the shown port on every IPv4
 * interface, so LAN players join too, and hands every connection to Paper's internal loopback
 * port behind a PROXY v2 header carrying the player's address.
 */
export interface FrontDoor {
  /** Hands `stream` to Paper as a player connecting from `client`. */
  accept(stream: Duplex, client: ClientAddress): void;
  close(): void;
}

const SIGNATURE = Buffer.from("0d0a0d0a000d0a515549540a", "hex");
const PROXY_COMMAND_V2 = 0x21;
const TCP_OVER_IPV4 = 0x11;
const TCP_OVER_IPV6 = 0x21;

export function openFrontDoor({
  listenPort,
  paperPort,
}: {
  listenPort: number;
  paperPort: number;
}): Promise<FrontDoor> {
  const streams = new Set<Duplex>();
  const accept = (stream: Duplex, client: ClientAddress) => {
    const paper = createConnection({ host: "127.0.0.1", port: paperPort });
    const close = () => {
      streams.delete(stream);
      streams.delete(paper);
      stream.destroy();
      paper.destroy();
    };
    for (const side of [stream, paper]) {
      streams.add(side);
      side.on("error", close);
      side.on("close", close);
    }
    paper.write(
      proxyV2Header(client, { address: "127.0.0.1", port: listenPort }),
    );
    stream.pipe(paper);
    paper.pipe(stream);
  };
  const server = createServer((socket) => {
    accept(socket, {
      address: socket.remoteAddress ?? "127.0.0.1",
      port: socket.remotePort ?? 0,
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", (error) => {
      reject(
        new AuthoredError(
          "Main.local.portTaken",
          { port: listenPort },
          { cause: error },
        ),
      );
    });
    server.listen(listenPort, "0.0.0.0", () => {
      server.on("error", (error) => {
        log.error("local", "Front door failed", { port: listenPort, error });
      });
      resolve({
        accept,
        close() {
          if (server.listening) server.close();
          for (const stream of streams) stream.destroy();
        },
      });
    });
  });
}

export function proxyV2Header(
  source: ClientAddress,
  destination: ClientAddress,
): Buffer {
  const from = unmapped(source.address),
    to = unmapped(destination.address);
  const ipv4 = isIPv4(from) && isIPv4(to);
  const addresses = ipv4
    ? Buffer.concat([ipv4Bytes(from), ipv4Bytes(to)])
    : Buffer.concat([ipv6Bytes(from), ipv6Bytes(to)]);
  const header = Buffer.alloc(8);
  header[0] = PROXY_COMMAND_V2;
  header[1] = ipv4 ? TCP_OVER_IPV4 : TCP_OVER_IPV6;
  header.writeUInt16BE(addresses.length + 4, 2);
  header.writeUInt16BE(source.port, 4);
  header.writeUInt16BE(destination.port, 6);
  return Buffer.concat([
    SIGNATURE,
    header.subarray(0, 4),
    addresses,
    header.subarray(4),
  ]);
}

function unmapped(address: string): string {
  const tail = address.toLowerCase().replace(/^::ffff:/, "");
  return isIPv4(tail) ? tail : address;
}

function ipv4Bytes(address: string): Buffer {
  return Buffer.from(address.split(".").map(Number));
}

function ipv6Bytes(address: string): Buffer {
  if (isIPv4(address))
    return Buffer.concat([
      Buffer.from("00000000000000000000ffff", "hex"),
      ipv4Bytes(address),
    ]);
  const text = address
    .split("%")[0]
    .replace(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/, (_, a, b, c, d) =>
      [(+a << 8) | +b, (+c << 8) | +d].map((n) => n.toString(16)).join(":"),
    );
  const sides = text.split("::");
  const left = sides.at(0);
  const right = sides.at(1);
  const groups = (part?: string) => (part ? part.split(":") : []);
  const head = groups(left),
    tail = groups(right);
  const all =
    right === undefined
      ? head
      : [
          ...head,
          ...Array.from({ length: 8 - head.length - tail.length }, () => "0"),
          ...tail,
        ];
  const bytes = Buffer.alloc(16);
  all.forEach((group, index) =>
    bytes.writeUInt16BE(Number.parseInt(group, 16), index * 2),
  );
  return bytes;
}
