import { createSocket } from "node:dgram";
import { createServer } from "node:net";
import { AuthoredError } from "launcher/main/platform/authored-error.ts";

function udpFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createSocket("udp4");
    socket.once("error", () => {
      socket.close();
      resolve(false);
    });
    socket.bind(port, "0.0.0.0", () =>
      socket.close(() => {
        resolve(true);
      }),
    );
  });
}

function tcpFree(port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(port, host, () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Local port unavailable."));
        return;
      }
      server.close((error) => {
        if (error) reject(error);
        else resolve(address.port);
      });
    });
  });
}

/** Hands out local ports no other server of this launcher has claimed. */
export class PortAllocator {
  private readonly claimed = new Set<number>();

  claim(port: number | undefined): void {
    if (port) this.claimed.add(port);
  }

  /**
   * A free TCP port, the preferred one when it still is, so the address LAN players saved survives a
   * restart. The TCP probe binds every interface, like the front door, and loopback too: on macOS a
   * program holding only `127.0.0.1` does not block the wildcard, yet would take the host's own joins.
   * With `udp`, the same number must also be free for UDP on every interface: the front door's port
   * is Bedrock's too (Geyser).
   */
  async allocate(preferred?: number, udp = false): Promise<number> {
    const probe = async (port: number) => {
      const free = await tcpFree(port, "0.0.0.0");
      await tcpFree(free, "127.0.0.1");
      if (udp && !(await udpFree(free)))
        throw new Error("Local port unavailable.");
      return free;
    };
    if (preferred) {
      try {
        return await probe(preferred);
      } catch {
        // The same world can use a new free port after a collision.
      }
    }
    for (let attempt = 0; attempt < 20; attempt++) {
      let port: number;
      try {
        port = await probe(0);
      } catch {
        continue;
      }
      if (!this.claimed.has(port)) {
        this.claimed.add(port);
        return port;
      }
    }
    throw new AuthoredError("Main.local.noPort");
  }
}
