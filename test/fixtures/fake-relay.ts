import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type TLSSocket } from "node:tls";
import type {
  AgentMessage,
  RelayMessage,
} from "launcher/shared/core/public-address.ts";
import { encodeFrame, FrameReader } from "launcher/main/sharing/relay-link.ts";

const tls = (name: string) =>
  readFileSync(new URL(`./relay-tls/${name}`, import.meta.url), "utf8");
export const RELAY_TEST_CA = tls("cert.pem");

/** The relay's agent side over real TLS, driven by the test. */
export async function fakeRelay() {
  const hellos: string[] = [];
  const renewals: string[] = [];
  const controls: TLSSocket[] = [];
  const attached = new Map<string, (socket: TLSSocket) => void>();
  const sockets = new Set<TLSSocket>();
  const waiters: (() => void)[] = [];
  const changed = () => { waiters.splice(0).forEach((wake) => { wake(); }); };
  const server = createServer(
    {
      key: tls("key.pem"),
      cert: tls("cert.pem"),
      ALPNProtocols: ["theatron-relay/1"],
    },
    (socket) => {
      sockets.add(socket);
      socket.on("close", () => {
        sockets.delete(socket);
        changed();
      });
      socket.on("error", () => socket.destroy());
      const reader = new FrameReader();
      const onData = (chunk: Buffer) => {
        for (const message of reader.push(chunk) as AgentMessage[]) {
          if (message.kind === "hello") {
            hellos.push(message.token);
            controls.push(socket);
          } else if (message.kind === "renew") renewals.push(message.token);
          else if (message.kind === "ping")
            socket.write(encodeFrame({ kind: "pong" }));
          else if (message.kind === "attach") {
            socket.off("data", onData);
            attached.get(message.connectionId)?.(socket);
            return;
          }
        }
        changed();
      };
      socket.on("data", onData);
    },
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const relay = {
    endpoint: {
      host: "localhost",
      port: (server.address() as { port: number }).port,
      ca: RELAY_TEST_CA,
    },
    hellos,
    renewals,
    controls,
    /** Resolves once `ready()` holds, re-checked on every agent message and closed socket. */
    async until(ready: () => boolean, ms = 5000) {
      const deadline = Date.now() + ms;
      while (!ready()) {
        if (Date.now() > deadline)
          throw new Error("Timed out waiting for the agent");
        await Promise.race([
          new Promise<void>((wake) => waiters.push(wake)),
          new Promise((resolve) => setTimeout(resolve, 20)),
        ]);
      }
    },
    send(message: RelayMessage, control = controls.at(-1)) {
      if (!control) throw new Error("No agent has connected");
      control.write(encodeFrame(message));
    },
    /** Announces a player and resolves with the agent's player connection once it attaches. */
    invite(
      clientAddress: string,
      clientPort: number,
      transport?: "bedrock",
    ): Promise<TLSSocket> {
      const connectionId = randomBytes(16).toString("hex");
      const player = new Promise<TLSSocket>((resolve) =>
        attached.set(connectionId, resolve),
      );
      relay.send({
        kind: "incoming",
        connectionId,
        clientAddress,
        clientPort,
        ...(transport ? { transport } : {}),
      });
      return player;
    },
    close() {
      for (const socket of sockets) socket.destroy();
      server.close();
    },
  };
  return relay;
}
