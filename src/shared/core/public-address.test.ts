import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CORE_PROTOCOL_VERSION } from "launcher/shared/core/snapshot.ts";
import {
  DatagramReader,
  RELAY_MAX_DATAGRAM_BYTES,
  encodeDatagram,
  publicAddress,
  publicAddressLabel,
} from "launcher/shared/core/public-address.ts";

interface Vectors {
  baseDomain: string;
  addresses: { serverId: string; address: string }[];
}

const vectors = JSON.parse(
  readFileSync(
    new URL(
      `../../../test/fixtures/core/${CORE_PROTOCOL_VERSION}/public-address-v1.json`,
      import.meta.url,
    ),
    "utf8",
  ),
) as Vectors;

describe("public address derivation", () => {
  test("has vectors to check", () => {
    expect(vectors.addresses.length).toBeGreaterThan(0);
  });

  test.each(vectors.addresses)(
    "derives $address from $serverId",
    ({ serverId, address }) => {
      expect(publicAddress(serverId, vectors.baseDomain)).toBe(address);
    },
  );

  test("labels are ten characters of the Crockford alphabet", () => {
    for (const { serverId } of vectors.addresses)
      expect(publicAddressLabel(serverId)).toMatch(/^[0-9a-hjkmnp-tv-z]{10}$/);
  });
});

describe("datagram framing", () => {
  test("round-trips datagrams split across chunks", () => {
    const first = new Uint8Array([1, 2, 3]);
    const second = new Uint8Array([4, 5]);
    const stream = new Uint8Array([
      ...encodeDatagram(first),
      ...encodeDatagram(second),
    ]);
    const reader = new DatagramReader();
    expect(reader.push(stream.slice(0, 4))).toEqual([]);
    expect(reader.push(stream.slice(4))).toEqual([first, second]);
  });

  test("rejects a datagram over the limit", () => {
    expect(() =>
      encodeDatagram(new Uint8Array(RELAY_MAX_DATAGRAM_BYTES + 1)),
    ).toThrow("Datagram too large");
    const reader = new DatagramReader();
    const length = RELAY_MAX_DATAGRAM_BYTES + 1;
    expect(() =>
      reader.push(new Uint8Array([length >> 8, length & 0xff])),
    ).toThrow("Datagram too large");
  });
});
