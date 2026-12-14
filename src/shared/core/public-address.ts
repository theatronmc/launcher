import { sha256 } from "@noble/hashes/sha2";
import { isNumber, isRecord, isString } from "launcher/shared/core/guards.ts";

/*
 * Online Sharing contract: the Public Address derivation and the agent-to-relay protocol v1. The
 * relay mirrors this file and reads the same vectors, `public-address-v1.json`.
 */

/** Lowercase Crockford base32: no `i`, `l`, `o`, `u`. */
export const PUBLIC_ADDRESS_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const PUBLIC_ADDRESS_LABEL_LENGTH = 10;

/** The first 50 bits of SHA-256 over the lowercase hyphenated server UUID, most significant first. */
export function publicAddressLabel(serverId: string): string {
  const digest = sha256(new TextEncoder().encode(serverId.toLowerCase()));
  let label = "";
  for (let i = 0; i < PUBLIC_ADDRESS_LABEL_LENGTH; i++) {
    let index = 0;
    for (let bit = i * 5; bit < i * 5 + 5; bit++)
      index = (index << 1) | (((digest[bit >> 3] ?? 0) >> (7 - (bit & 7))) & 1);
    label += PUBLIC_ADDRESS_ALPHABET.charAt(index);
  }
  return label;
}

export function publicAddress(serverId: string, baseDomain: string): string {
  return `${publicAddressLabel(serverId)}.${baseDomain.toLowerCase()}`;
}

/** The default token lifetime; the launcher renews at half of each token's own `exp - iat`. */
export const PUBLIC_ADDRESS_TOKEN_TTL_SECONDS = 600;

/** `POST /api/tenants/servers/:serverId/public-address-token`. */
export interface PublicAddressTokenResponse {
  token: string;
  address: string;
  /** ISO-8601. */
  expiresAt: string;
  /** The Bedrock Relay Port; Bedrock players type `<address>:<bedrockPort>`. */
  bedrockPort?: number;
}

export function isPublicAddressTokenResponse(
  value: unknown,
): value is PublicAddressTokenResponse {
  return (
    isRecord(value) &&
    isString(value.token) &&
    isString(value.address) &&
    isString(value.expiresAt) &&
    (value.bedrockPort === undefined || isNumber(value.bedrockPort))
  );
}

export const RELAY_PROTOCOL_VERSION = 1;
export const RELAY_ALPN = "theatron-relay/1";
/** Each control message is a 4-byte big-endian length, then UTF-8 JSON of at most this size. */
export const RELAY_MAX_FRAME_BYTES = 16 * 1024;
export const RELAY_PING_INTERVAL_MS = 15_000;
export const RELAY_DEAD_AFTER_MS = 45_000;
/**
 * On a Bedrock attach each datagram is a 2-byte big-endian length, then its bytes, both ways. A
 * length above this closes the attach.
 */
export const RELAY_MAX_DATAGRAM_BYTES = 1500;

/** The transport of an `incoming` player: a Java TCP stream, or Bedrock datagrams. */
export type RelayTransport = "java" | "bedrock";

export function encodeDatagram(datagram: Uint8Array): Uint8Array {
  if (datagram.length > RELAY_MAX_DATAGRAM_BYTES)
    throw new Error("Datagram too large");
  const frame = new Uint8Array(2 + datagram.length);
  frame[0] = datagram.length >> 8;
  frame[1] = datagram.length & 0xff;
  frame.set(datagram, 2);
  return frame;
}

/** Splits a Bedrock attach's byte stream into datagrams; keeps a partial frame for the next chunk. */
export class DatagramReader {
  private buffer = new Uint8Array(0);

  push(chunk: Uint8Array): Uint8Array[] {
    const joined = new Uint8Array(this.buffer.length + chunk.length);
    joined.set(this.buffer);
    joined.set(chunk, this.buffer.length);
    const datagrams: Uint8Array[] = [];
    let offset = 0;
    while (joined.length - offset >= 2) {
      const length = ((joined[offset] ?? 0) << 8) | (joined[offset + 1] ?? 0);
      if (length > RELAY_MAX_DATAGRAM_BYTES)
        throw new Error("Datagram too large");
      if (joined.length - offset - 2 < length) break;
      datagrams.push(joined.slice(offset + 2, offset + 2 + length));
      offset += 2 + length;
    }
    this.buffer = joined.slice(offset);
    return datagrams;
  }
}

export type RelayCloseReason =
  | "expired"
  | "taken_over"
  | "address_in_use"
  | "bad_token"
  | "draining"
  | "protocol";

export type AgentMessage =
  | { kind: "hello"; protocol: typeof RELAY_PROTOCOL_VERSION; token: string }
  | { kind: "renew"; token: string }
  | { kind: "ping" }
  | { kind: "pong" }
  | { kind: "attach"; connectionId: string };

export type RelayMessage =
  | { kind: "ready"; address: string; expiresAt: string }
  | { kind: "renewed"; expiresAt: string }
  | {
      kind: "incoming";
      connectionId: string;
      clientAddress: string;
      clientPort: number;
      /** Absent means `java`. */
      transport?: RelayTransport;
    }
  | { kind: "closed"; reason: RelayCloseReason }
  | { kind: "ping" }
  | { kind: "pong" };
