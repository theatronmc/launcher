import { createServer } from "node:net";
import type { Duplex } from "node:stream";

export async function freePort(host = "127.0.0.1"): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as { port: number };
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** Writes `text` and resolves once it comes back: the pipe works both ways. */
export function echoed(socket: Duplex, text: string): Promise<string> {
  return new Promise((resolve) => {
    const read = (data: Buffer) => {
      if (!data.toString().includes(text)) return;
      socket.off("data", read);
      resolve(text);
    };
    socket.on("data", read);
    socket.write(text);
  });
}

export const closed = (socket: Duplex) =>
  new Promise<void>((resolve) => {
    if (socket.destroyed) resolve();
    else
      socket.once("close", () => {
        resolve();
      });
  });
