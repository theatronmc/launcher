import { createSocket } from "node:dgram";
import type { Duplex } from "node:stream";
import {
  DatagramReader,
  encodeDatagram,
} from "launcher/shared/core/public-address.ts";
import { log } from "launcher/main/platform/logger.ts";

/**
 * One relayed Bedrock player: the attach carries length-framed datagrams, and a UDP
 * socket on loopback trades them with Geyser. Geyser sees one client per flow, from `127.0.0.1`:
 * the friend's real address does not reach it in this version.
 */
export function bridgeBedrock(player: Duplex, geyserPort: number): void {
  const udp = createSocket("udp4");
  const reader = new DatagramReader();
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    udp.close();
    player.destroy();
  };
  udp.on("message", (datagram) => {
    if (player.writable) player.write(encodeDatagram(datagram));
  });
  udp.on("error", (error: NodeJS.ErrnoException) => {
    // A connected UDP socket reports Geyser's closed port as ECONNREFUSED: Geyser may be restarting,
    // and RakNet retries, so the flow stays until the relay or the player ends it.
    if (error.code === "ECONNREFUSED") return;
    log.warn("sharing", "Bedrock bridge failed", { error });
    close();
  });
  udp.bind(0, "127.0.0.1", () => {
    udp.connect(geyserPort, "127.0.0.1", () => {
      player.on("data", (chunk: Buffer) => {
        try {
          for (const datagram of reader.push(chunk)) udp.send(datagram);
        } catch (error) {
          log.warn("sharing", "Unreadable Bedrock frame", { error });
          close();
        }
      });
      player.resume();
    });
  });
  // Datagrams that arrive before the UDP socket is ready wait in the stream's buffer.
  player.pause();
  player.on("close", close);
  player.on("error", close);
}
