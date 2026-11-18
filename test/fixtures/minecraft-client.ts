import { connect, type Socket } from "node:net";

function varint(value: number): Buffer {
  const bytes: number[] = [];
  do {
    bytes.push((value & 0x7f) | (value > 0x7f ? 0x80 : 0));
    value >>>= 7;
  } while (value);
  return Buffer.from(bytes);
}

function string(value: string): Buffer {
  const bytes = Buffer.from(value, "utf8");
  return Buffer.concat([varint(bytes.length), bytes]);
}

function packet(id: number, ...fields: Buffer[]): Buffer {
  const body = Buffer.concat([varint(id), ...fields]);
  return Buffer.concat([varint(body.length), body]);
}

function readVarint(buffer: Buffer, offset: number): [number, number] | null {
  let value = 0;
  for (let shift = 0, at = offset; at < buffer.length; shift += 7, at++) {
    value |= (buffer[at] & 0x7f) << shift;
    if (!(buffer[at] & 0x80)) return [value, at + 1];
  }
  return null;
}

/** The first packet's first string field: the status JSON, or a login disconnect's reason. */
function firstString(buffer: Buffer): string | null {
  const length = readVarint(buffer, 0);
  if (!length || buffer.length < length[1] + length[0]) return null;
  const id = readVarint(buffer, length[1]);
  const size = id && readVarint(buffer, id[1]);
  if (!size) return null;
  return buffer.subarray(size[1], size[1] + size[0]).toString("utf8");
}

export interface MinecraftClient {
  socket: Socket;
  /** Resolves with the first reply's text, or null when the server closes without one. */
  reply: Promise<string | null>;
  closed: Promise<void>;
}

/**
 * An unmodified Java client's first bytes: the handshake carrying the typed hostname, then a status
 * request (`next: 1`) or a login start (`next: 2`).
 */
export function minecraftClient(options: {
  port: number;
  hostname: string;
  next: 1 | 2;
  host?: string;
}): MinecraftClient {
  const socket = connect(options.port, options.host ?? "127.0.0.1");
  const port = Buffer.alloc(2);
  port.writeUInt16BE(25565);
  const hello = [
    packet(
      0,
      varint(769),
      string(options.hostname),
      port,
      varint(options.next),
    ),
    options.next === 1
      ? packet(0)
      : packet(0, string("Friend"), Buffer.alloc(16)),
  ];
  socket.write(Buffer.concat(hello));
  let received = Buffer.alloc(0);
  const reply = new Promise<string | null>((resolve) => {
    socket.on("data", (data: Buffer) => {
      received = Buffer.concat([received, data]);
      const text = firstString(received);
      if (text !== null) resolve(text);
    });
    socket.on("close", () => { resolve(null); });
  });
  socket.on("error", () => socket.destroy());
  const closed = new Promise<void>((resolve) =>
    socket.once("close", () => { resolve(); }),
  );
  return { socket, reply, closed };
}
