import { afterEach, describe, expect, test } from "bun:test";
import { connect, createServer, type Socket } from "node:net";
import { networkInterfaces } from "node:os";
import { duplexPair } from "node:stream";
import {
  openFrontDoor,
  type FrontDoor,
} from "launcher/main/sharing/front-door.ts";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { echoed, freePort } from "launcher-test/fixtures/net.ts";
import { rejection } from "launcher-test/fixtures/rejection.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => {
    close();
  });
});

async function door(
  paperPort: number,
): Promise<{ door: FrontDoor; port: number }> {
  const port = await freePort();
  const opened = await openFrontDoor({ listenPort: port, paperPort });
  cleanup.push(() => {
    opened.close();
  });
  return { door: opened, port };
}

describe("front door", () => {
  test("hands the host's own join to Paper as 127.0.0.1, then pipes both ways", async () => {
    const paper = await fakePaper();
    cleanup.push(() => {
      paper.close();
    });
    const { port } = await door(paper.port);
    const client: Socket = connect(port, "127.0.0.1");
    cleanup.push(() => client.destroy());

    expect(await echoed(client, "handshake")).toBe("handshake");
    expect(paper.connections).toHaveLength(1);
    expect(paper.connections[0].source.address).toBe("127.0.0.1");
    expect(paper.connections[0].destination).toEqual({
      address: "127.0.0.1",
      port,
    });
  });

  const lan = lanIPv4(networkInterfaces());
  test.skipIf(!lan)(
    "hands a LAN player to Paper with their own IPv4 address",
    async () => {
      const paper = await fakePaper();
      cleanup.push(() => {
        paper.close();
      });
      const { port } = await door(paper.port);
      const address = lan ?? "";
      const client = connect(port, address);
      cleanup.push(() => client.destroy());

      expect(await echoed(client, "handshake")).toBe("handshake");
      expect(paper.connections[0].source.address).toBe(address);
    },
  );

  test("hands a relayed player to Paper with the friend's IPv4 address", async () => {
    const paper = await fakePaper();
    cleanup.push(() => {
      paper.close();
    });
    const { door: frontDoor, port } = await door(paper.port);
    const [inside, player] = duplexPair();

    frontDoor.accept(inside, { address: "203.0.113.7", port: 40000 });

    expect(await echoed(player, "login")).toBe("login");
    expect(paper.connections[0].source).toEqual({
      address: "203.0.113.7",
      port: 40000,
    });
    expect(paper.connections[0].destination).toEqual({
      address: "127.0.0.1",
      port,
    });
  });

  test("hands a relayed player to Paper with the friend's IPv6 address", async () => {
    const paper = await fakePaper();
    cleanup.push(() => {
      paper.close();
    });
    const { door: frontDoor, port } = await door(paper.port);
    const [inside, player] = duplexPair();

    frontDoor.accept(inside, { address: "2001:db8::7", port: 40001 });

    expect(await echoed(player, "login")).toBe("login");
    expect(paper.connections[0].source).toEqual({
      address: "2001:db8::7",
      port: 40001,
    });
    expect(paper.connections[0].destination).toEqual({
      address: "::ffff:7f00:1",
      port,
    });
  });

  test("closing a relayed player's stream disconnects only that player", async () => {
    const paper = await fakePaper();
    cleanup.push(() => {
      paper.close();
    });
    const { door: frontDoor, port } = await door(paper.port);
    const local = connect(port, "127.0.0.1");
    cleanup.push(() => local.destroy());
    await echoed(local, "local");
    const [inside, player] = duplexPair();
    frontDoor.accept(inside, { address: "203.0.113.7", port: 40000 });
    await echoed(player, "relayed");

    const relayedAtPaper = paper.connections[1].socket;
    const gone = new Promise((resolve) =>
      relayedAtPaper.once("close", resolve),
    );
    inside.destroy();
    await gone;

    expect(await echoed(local, "still here")).toBe("still here");
  });

  test("a port already in use fails with an error naming the port", async () => {
    const taken = createServer();
    await new Promise<void>((resolve) => taken.listen(0, "0.0.0.0", resolve));
    cleanup.push(() => taken.close());
    const { port } = taken.address() as { port: number };

    expect(
      await rejection(openFrontDoor({ listenPort: port, paperPort: 1 })),
    ).toContain(`Port ${String(port)} is in use by another program`);
  });
});
