import { afterEach, describe, expect, test } from "bun:test";
import { createSocket } from "node:dgram";
import { connect } from "node:net";
import {
  DatagramReader,
  encodeDatagram,
} from "launcher/shared/core/public-address.ts";
import {
  openFrontDoor,
  type FrontDoor,
} from "launcher/main/sharing/front-door.ts";
import { SharingRefused } from "launcher/shared/sharing-refused.ts";
import { RelayLink, retryDelayMs } from "launcher/main/sharing/relay-link.ts";
import { fakePaper } from "launcher-test/fixtures/fake-paper.ts";
import { fakeRelay } from "launcher-test/fixtures/fake-relay.ts";
import { closed, echoed, freePort } from "launcher-test/fixtures/net.ts";

const ADDRESS = "9t4wpzaxqt.play.theatronmc.com";
const cleanup: (() => void)[] = [];
afterEach(() => {
  cleanup.splice(0).forEach((close) => {
    close();
  });
});

/** A token shaped like the engine's: only `iat` and `exp` matter to the link. */
function jwt(lifetimeSeconds: number, name: string): string {
  const iat = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({ name, iat, exp: iat + lifetimeSeconds }),
  ).toString("base64url");
  return `header.${payload}.signature`;
}
const label = (token: string) =>
  (
    JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as {
      name: string;
    }
  ).name;

interface GrantResponse {
  token: string;
  address: string;
  expiresAt: string;
  bedrockPort?: number;
}

/** Answers like the engine's token endpoint; throwing is the engine refusing or being down. */
type Grant = () => GrantResponse;

/** Geyser as far as the bridge can tell: a loopback UDP socket that echoes with a prefix. */
async function fakeGeyser() {
  const udp = createSocket("udp4");
  const sources: number[] = [];
  udp.on("message", (datagram, from) => {
    sources.push(from.port);
    udp.send(
      Buffer.concat([Buffer.from("geyser:"), datagram]),
      from.port,
      from.address,
    );
  });
  await new Promise<void>((resolve) => udp.bind(0, "127.0.0.1", resolve));
  return { port: udp.address().port, sources, close: () => udp.close() };
}

async function setup(grant?: Grant, geyserPort?: number) {
  const relay = await fakeRelay();
  const paper = await fakePaper();
  const port = await freePort();
  const door: FrontDoor = await openFrontDoor({
    listenPort: port,
    paperPort: paper.port,
  });
  let issued = 0;
  const attempts: number[] = [];
  const link = new RelayLink({
    endpoint: relay.endpoint,
    token: () =>
      new Promise<GrantResponse>((resolve) => {
        resolve(
          (
            grant ??
            (() => ({
              token: `token-${String(++issued)}`,
              address: ADDRESS,
              expiresAt: new Date(Date.now() + 600_000).toISOString(),
            }))
          )(),
        );
      }),
    frontDoor: () => door,
    geyserPort: () => geyserPort,
    retryDelayMs(attempt) {
      attempts.push(attempt);
      return retryDelayMs(attempt, 20, 100);
    },
  });
  cleanup.push(() => {
    link.stop();
    door.close();
    paper.close();
    relay.close();
  });
  return { relay, paper, door, port, link, attempts };
}

async function active(
  relay: Awaited<ReturnType<typeof fakeRelay>>,
  link: RelayLink,
) {
  await relay.until(() => relay.hellos.length > 0);
  relay.send({
    kind: "ready",
    address: ADDRESS,
    expiresAt: new Date(Date.now() + 600_000).toISOString(),
  });
  await relay.until(() => link.state.kind === "active");
}

describe("relay link", () => {
  test("switching on presents the engine token and becomes active with the address", async () => {
    const { relay, link } = await setup();
    link.start();
    expect(link.state).toEqual({ kind: "connecting" });

    await active(relay, link);

    expect(relay.hellos).toEqual(["token-1"]);
    expect(link.state).toEqual({ kind: "active", address: ADDRESS });
  });

  test("a relayed player reaches Paper with the friend's real address", async () => {
    const { relay, paper, port, link } = await setup();
    link.start();
    await active(relay, link);

    const player = await relay.invite("203.0.113.7", 40000);

    expect(await echoed(player, "handshake")).toBe("handshake");
    expect(paper.connections[0].source).toEqual({
      address: "203.0.113.7",
      port: 40000,
    });
    expect(paper.connections[0].destination).toEqual({
      address: "127.0.0.1",
      port,
    });
  });

  test("a Bedrock token's port joins the active state", async () => {
    const { relay, link } = await setup(() => ({
      token: jwt(600, "bedrock"),
      address: ADDRESS,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      bedrockPort: 24817,
    }));
    link.start();
    await active(relay, link);

    expect(link.state).toEqual({
      kind: "active",
      address: ADDRESS,
      bedrockPort: 24817,
    });
  });

  test("a relayed Bedrock player trades framed datagrams with Geyser over loopback UDP", async () => {
    const geyser = await fakeGeyser();
    cleanup.push(geyser.close);
    const { relay, paper, link } = await setup(undefined, geyser.port);
    link.start();
    await active(relay, link);

    const player = await relay.invite("198.51.100.9", 19132, "bedrock");
    const reader = new DatagramReader();
    const replies: string[] = [];
    player.on("data", (chunk: Buffer) => {
      for (const datagram of reader.push(chunk))
        replies.push(Buffer.from(datagram).toString());
    });
    player.write(encodeDatagram(Buffer.from("ping")));
    player.write(encodeDatagram(Buffer.from("open")));
    await relay.until(() => replies.length === 2);

    expect(replies).toEqual(["geyser:ping", "geyser:open"]);
    // One loopback socket per flow, and nothing reached Paper's TCP front door.
    expect(new Set(geyser.sources).size).toBe(1);
    expect(paper.connections).toHaveLength(0);

    link.stop();
    await closed(player);
  });

  test("a changed Bedrock port on renewal opens a new session with the new token", async () => {
    let issued = 0;
    const { relay, link } = await setup(() => ({
      token: jwt(0.2, `token-${String(++issued)}`),
      address: ADDRESS,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      ...(issued > 1 ? { bedrockPort: 24817 } : {}),
    }));
    link.start();
    await active(relay, link);

    await relay.until(() => relay.hellos.length === 2);

    expect(relay.hellos.map(label)).toEqual(["token-1", "token-2"]);
    expect(relay.renewals).toEqual([]);
  });

  test("switching off disconnects relayed players and keeps the host's local join", async () => {
    const { relay, port, link } = await setup();
    link.start();
    await active(relay, link);
    const player = await relay.invite("203.0.113.7", 40000);
    await echoed(player, "in");
    const local = connect(port, "127.0.0.1");
    cleanup.push(() => local.destroy());
    await echoed(local, "host");

    link.stop();

    await closed(player);
    await closed(relay.controls[0]);
    expect(link.state).toEqual({ kind: "off" });
    expect(await echoed(local, "still playing")).toBe("still playing");
  });

  test("a server stop ends sharing with its reason", async () => {
    const { relay, link } = await setup();
    link.start();
    await active(relay, link);
    const player = await relay.invite("203.0.113.7", 40000);

    link.stop("server_stopped");

    await closed(player);
    expect(link.state).toEqual({ kind: "stopped", reason: "server_stopped" });
  });

  test("a relay restart reconnects by itself", async () => {
    const { relay, link } = await setup();
    link.start();
    await active(relay, link);

    relay.send({ kind: "closed", reason: "draining" });
    relay.controls[0].destroy();
    await relay.until(() => link.state.kind === "reconnecting");
    await relay.until(() => relay.hellos.length === 2);
    relay.send({
      kind: "ready",
      address: ADDRESS,
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
    });

    await relay.until(() => link.state.kind === "active");
    expect(relay.hellos).toEqual(["token-1", "token-2"]);
  });

  test("a lost connection reconnects too", async () => {
    const { relay, link } = await setup();
    link.start();
    await active(relay, link);

    relay.controls[0].destroy();

    await relay.until(() => relay.hellos.length === 2);
  });

  for (const reason of ["taken_over", "address_in_use", "bad_token"] as const)
    test(`${reason} stops without retrying, and players already in stay`, async () => {
      const { relay, link } = await setup();
      link.start();
      await active(relay, link);
      const player = await relay.invite("203.0.113.7", 40000);

      relay.send({ kind: "closed", reason });

      await relay.until(() => link.state.kind === "stopped");
      expect(link.state).toEqual({ kind: "stopped", reason });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(relay.hellos).toHaveLength(1);
      expect(await echoed(player, "still in")).toBe("still in");
    });

  test("the token lapsing keeps players in and reconnects for new ones", async () => {
    let engineUp = true;
    let issued = 0;
    const { relay, link } = await setup(() => {
      if (!engineUp) throw new Error("Theatron unreachable");
      return {
        token: `token-${String(++issued)}`,
        address: ADDRESS,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      };
    });
    link.start();
    await active(relay, link);
    const player = await relay.invite("203.0.113.7", 40000);
    engineUp = false;

    relay.send({ kind: "closed", reason: "expired" });

    await relay.until(() => link.state.kind === "reconnecting");
    expect(await echoed(player, "still in")).toBe("still in");
    engineUp = true;
    await relay.until(() => relay.hellos.length === 2);
  });

  for (const reason of ["not_allowed", "signed_out"] as const)
    test(`the engine refusing the token (${reason}) stops without dialling`, async () => {
      const { relay, link } = await setup(() => {
        throw new SharingRefused(reason);
      });

      link.start();

      await relay.until(() => link.state.kind === "stopped");
      expect(link.state).toEqual({ kind: "stopped", reason });
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(relay.hellos).toHaveLength(0);
    });

  test("an unreachable engine retries with backoff until it answers", async () => {
    let attempts = 0;
    const { relay, link } = await setup(() => {
      if (++attempts < 3) throw new Error("Theatron unreachable");
      return {
        token: "token-3",
        address: ADDRESS,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      };
    });

    link.start();

    await relay.until(() => link.state.kind === "reconnecting");
    await relay.until(() => relay.hellos.length === 1);
    expect(relay.hellos).toEqual(["token-3"]);
    expect(attempts).toBe(3);
  });

  test("the token is renewed at half its lifetime, whatever the host's clock says", async () => {
    let issued = 0;
    const { relay, link } = await setup(() => ({
      token: jwt(1, `token-${String(++issued)}`),
      address: ADDRESS,
      expiresAt: new Date(Date.now() + 1000).toISOString(),
    }));
    link.start();
    await relay.until(() => relay.hellos.length === 1);
    const started = Date.now();

    relay.send({
      kind: "ready",
      address: ADDRESS,
      expiresAt: new Date(started - 3_600_000).toISOString(),
    });

    await relay.until(() => relay.renewals.length === 1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
    expect(Date.now() - started).toBeLessThan(900);
    expect(label(relay.renewals[0])).toBe("token-2");
  });

  test("a refused renewal says why, keeps the address until the relay expires it, and players stay", async () => {
    let issued = 0;
    const { relay, link } = await setup(() => {
      if (++issued > 1) throw new SharingRefused("not_allowed");
      return {
        token: jwt(1, "token-1"),
        address: ADDRESS,
        expiresAt: new Date(Date.now() + 1000).toISOString(),
      };
    });
    link.start();
    await relay.until(() => relay.hellos.length === 1);
    relay.send({
      kind: "ready",
      address: ADDRESS,
      expiresAt: new Date(Date.now() + 1000).toISOString(),
    });
    await relay.until(() => link.state.kind === "active");
    const player = await relay.invite("203.0.113.7", 40000);

    await relay.until(() => link.state.kind === "stopped");

    expect(link.state).toEqual({ kind: "stopped", reason: "not_allowed" });
    expect(relay.controls[0].destroyed).toBe(false);
    relay.send({ kind: "closed", reason: "expired" });
    relay.controls[0].destroy();
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(relay.hellos).toHaveLength(1);
    expect(link.state).toEqual({ kind: "stopped", reason: "not_allowed" });
    expect(await echoed(player, "still in")).toBe("still in");
  });

  test("reconnects start from a one-second backoff again after renewals kept failing", async () => {
    let issued = 0;
    const { relay, link, attempts } = await setup(() => {
      if (++issued > 1 && issued < 5) throw new Error("Theatron unreachable");
      return {
        token: jwt(1, `token-${String(issued)}`),
        address: ADDRESS,
        expiresAt: new Date(Date.now() + 1000).toISOString(),
      };
    });
    link.start();
    await relay.until(() => relay.hellos.length === 1);
    relay.send({
      kind: "ready",
      address: ADDRESS,
      expiresAt: new Date().toISOString(),
    });
    await relay.until(() => issued >= 4, 10_000);
    expect(attempts).toEqual([0, 1, 2]);

    relay.send({ kind: "closed", reason: "expired" });

    await relay.until(() => relay.hellos.length === 2);
    expect(attempts).toEqual([0, 1, 2, 0]);
    expect(retryDelayMs(0)).toBe(1000);
  });
});
