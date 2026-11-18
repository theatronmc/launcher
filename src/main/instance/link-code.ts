import { isIPv6 } from "node:net";
import type { DiscoveredInstance } from "launcher/main/instance/discover-instance.ts";
import type { DiscoveryProblem } from "launcher/main/instance/discovery-problem.ts";

const PREFIX = "th1_";
const FINGERPRINT_BYTES = 32;
const SECRET_BYTES = 32;
const ORIGIN_MAX_LENGTH = 100;

const BASE64URL = /^[A-Za-z\d_-]+$/;
const ORIGIN = /^(https?):\/\/(\[[^\]]*\]|[^/?#@:[\]]+)(?::([1-9]\d{0,4}))?$/;
const DNS_NAME =
  /^[a-z\d]([a-z\d-]{0,61}[a-z\d])?(\.[a-z\d]([a-z\d-]{0,61}[a-z\d])?)*$/;
const IPV4 = /^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/;

export interface LinkCodeParts {
  /** SHA-256 of the instance trust root's public key, 64 lowercase hex characters. */
  fingerprint: string;
  engineOrigin: string;
}

function isIpv6Literal(address: string): boolean {
  if (!isIPv6(address) || !/^[\da-f:.]+$/.test(address)) return false;
  return !new URL(`http://[${address}]`).hostname.startsWith("[::ffff:");
}

/**
 * The grammar a link code's engine origin must meet: exactly `http(s)://host[:port]`, a lowercase
 * DNS name, a dotted-quad IPv4 or a bracketed IPv6 address, and a port that is not the scheme's
 * default.
 */
function isEngineOrigin(value: string): boolean {
  if (value.length > ORIGIN_MAX_LENGTH || value.includes("%")) return false;
  const match = ORIGIN.exec(value);
  if (!match) return false;
  const [, scheme, host, port] = match as unknown as [
    string,
    "http" | "https",
    string,
    string | undefined,
  ];
  const hostValid = host.startsWith("[")
    ? isIpv6Literal(host.slice(1, -1))
    : IPV4.test(host)
      ? host.split(".").every((part) => Number(part) <= 255)
      : DNS_NAME.test(host);
  return (
    hostValid &&
    (port === undefined ||
      (Number(port) <= 65535 &&
        Number(port) !== (scheme === "http" ? 80 : 443)))
  );
}

/**
 * Reads a `th1_` link code without using its secret: the fingerprint of the instance root it pins
 * and the engine origin it enrolls with. `null` when the code is not a well-formed v1 code.
 */
export function linkCodeFingerprint(code: string): LinkCodeParts | null {
  if (!code.startsWith(PREFIX)) return null;
  const encoded = code.slice(PREFIX.length);
  if (!BASE64URL.test(encoded)) return null;
  const bytes = Buffer.from(encoded, "base64url");
  if (bytes.toString("base64url") !== encoded) return null;
  const head = FINGERPRINT_BYTES + SECRET_BYTES;
  if (bytes.length <= head) return null;
  const originBytes = bytes.subarray(head);
  if (originBytes.some((byte) => byte < 0x21 || byte > 0x7e)) return null;
  const engineOrigin = originBytes.toString("ascii");
  if (!isEngineOrigin(engineOrigin)) return null;
  return {
    fingerprint: bytes.subarray(0, FINGERPRINT_BYTES).toString("hex"),
    engineOrigin,
  };
}

/**
 * Whether a link code belongs to this instance: it must pin the instance's own trust root and
 * enroll with its API. A code from elsewhere is refused before anything is sent to it.
 */
export function checkLinkCode(
  code: string,
  instance: Pick<DiscoveredInstance, "apiOrigin" | "trust">,
): { ok: true } | { ok: false; problem: DiscoveryProblem } {
  const parts = linkCodeFingerprint(code);
  if (!parts) return { ok: false, problem: { code: "invalid-link-code" } };
  if (instance.trust === null)
    return {
      ok: false,
      problem: { code: "untrusted-instance", origin: instance.apiOrigin },
    };
  if (
    parts.fingerprint !== instance.trust.rootFingerprint ||
    parts.engineOrigin !== instance.apiOrigin
  )
    return {
      ok: false,
      problem: { code: "foreign-link-code", origin: instance.apiOrigin },
    };
  return { ok: true };
}
