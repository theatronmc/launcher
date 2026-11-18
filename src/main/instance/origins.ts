import type {
  DiscoveryOutcome,
  DiscoveryProblem,
} from "launcher/main/instance/discovery-problem.ts";

const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Why an origin cannot be an instance origin; `null` when it can. */
export function originProblem(url: URL): DiscoveryProblem | null {
  if (url.protocol !== "https:" && url.protocol !== "http:")
    return { code: "unsupported-scheme" };
  if (url.username || url.password) return { code: "credentials-in-address" };
  if (url.protocol === "http:" && !isLoopbackOrigin(url))
    return { code: "insecure-origin", origin: url.origin };
  return null;
}

function isLoopbackOrigin(url: URL): boolean {
  return LOOPBACK_HOSTS.includes(url.hostname);
}

/** A development instance: plain HTTP on this computer. */
export function isLoopbackHttp(origin: string): boolean {
  const url = new URL(origin);
  return url.protocol === "http:" && isLoopbackOrigin(url);
}

/** An instance origin: HTTPS, or HTTP on loopback only; no credentials, path, query or fragment. */
export function configuredOrigin(value: string): string {
  const url = new URL(value);
  if (originProblem(url) || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(
      "Launcher origins require HTTPS (HTTP is allowed only on loopback).",
    );
  }
  return url.origin;
}

export type EnteredOrigin = DiscoveryOutcome<{
  origin: string;
  loopback: boolean;
}>;

/**
 * The origin of what a person typed: `host`, `host:port`, `https://host` or a panel URL with a
 * path. Anything after the origin is dropped. A bare host is HTTPS, or HTTP on loopback.
 */
export function enteredOrigin(input: string): EnteredOrigin {
  const text = input.trim();
  if (text === "" || /\s/.test(text))
    return { ok: false, problem: { code: "invalid-address" } };
  const scheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(scheme ? text : `https://${text}`);
    if (!scheme && isLoopbackOrigin(url)) url = new URL(`http://${text}`);
  } catch {
    return { ok: false, problem: { code: "invalid-address" } };
  }
  const problem = originProblem(url);
  return problem
    ? { ok: false, problem }
    : { ok: true, origin: url.origin, loopback: isLoopbackOrigin(url) };
}

interface RelayEndpoint {
  host: string;
  port: number;
  text: string;
}

function parseRelayEndpoint(value: string): RelayEndpoint | null {
  const match = /^([a-z\d.-]+):(\d{1,5})$/i.exec(value);
  const host = match?.[1]?.toLowerCase();
  const port = Number(match?.[2]);
  if (!host || port < 1 || port > 65535) return null;
  return { host, port, text: `${host}:${String(port)}` };
}

export function isRelayEndpoint(value: string): boolean {
  return parseRelayEndpoint(value) !== null;
}

/** The Online Sharing relay's agent endpoint, `host:port`. */
export function relayEndpoint(value: string): RelayEndpoint {
  const parsed = parseRelayEndpoint(value);
  if (!parsed) throw new Error("The relay endpoint must be host:port.");
  return parsed;
}

export function serverUrl(origin: string, serverId: string): string {
  if (
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(serverId)
  ) {
    throw new Error("Invalid server id.");
  }
  return `${configuredOrigin(origin)}/workspace/servers/${serverId}/overview`;
}
