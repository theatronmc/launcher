import { createServer, type Socket } from "node:net";

export interface ProxiedConnection {
  source: { address: string; port: number };
  destination: { address: string; port: number };
  socket: Socket;
}

const SIGNATURE = Buffer.from("0d0a0d0a000d0a515549540a", "hex");

function ip(bytes: Buffer): string {
  if (bytes.length === 4) return [...bytes].join(".");
  const groups = [];
  for (let i = 0; i < 16; i += 2)
    groups.push(bytes.readUInt16BE(i).toString(16));
  return groups.join(":").replace(/(^|:)0(:0)+(:|$)/, "::");
}

/**
 * Paper with `proxies.proxy-protocol: true`: refuses a connection without a PROXY v2 header, then
 * echoes every byte after it, so a client can prove the pipe works both ways.
 */
export async function fakePaper() {
  const connections: ProxiedConnection[] = [];
  const refused: Buffer[] = [];
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    let buffer = Buffer.alloc(0);
    const read = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 16) return;
      if (!buffer.subarray(0, 12).equals(SIGNATURE) || buffer[12] !== 0x21) {
        refused.push(buffer);
        socket.destroy();
        return;
      }
      const length = buffer.readUInt16BE(14);
      if (buffer.length < 16 + length) return;
      const size = buffer[13] === 0x11 ? 4 : 16;
      const body = buffer.subarray(16, 16 + length);
      connections.push({
        source: {
          address: ip(body.subarray(0, size)),
          port: body.readUInt16BE(size * 2),
        },
        destination: {
          address: ip(body.subarray(size, size * 2)),
          port: body.readUInt16BE(size * 2 + 2),
        },
        socket,
      });
      socket.off("data", read);
      const rest = buffer.subarray(16 + length);
      if (rest.length) socket.write(rest);
      socket.on("data", (data) => socket.write(data));
    };
    socket.on("data", read);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    port: (server.address() as { port: number }).port,
    connections,
    refused,
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
}
