import { afterEach, expect, test } from "bun:test";
import { connect } from "node:net";
import { networkInterfaces } from "node:os";
import { openFrontDoor } from "launcher/main/sharing/front-door.ts";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { echoed, freePort } from "launcher-test/fixtures/net.ts";

const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => {
    close();
  });
});

test("hands a LAN player to Paper with their own IPv4 address", async () => {
  const address = lanIPv4(networkInterfaces());
  if (!address)
    throw new Error(
      "This test needs a private LAN IPv4 address on this machine: connect to a network.",
    );
  const paper = await fakePaper();
  cleanup.push(() => {
    paper.close();
  });
  const port = await freePort();
  const door = await openFrontDoor({ listenPort: port, paperPort: paper.port });
  cleanup.push(() => {
    door.close();
  });
  const client = connect(port, address);
  cleanup.push(() => client.destroy());

  expect(await echoed(client, "handshake")).toBe("handshake");
  expect(paper.connections[0].source.address).toBe(address);
});
