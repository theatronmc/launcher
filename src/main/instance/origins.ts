const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** Why an origin cannot be an instance origin; `null` when it can. */
export type OriginRefusal = "scheme" | "credentials" | "insecure";

export function originRefusal(url: URL): OriginRefusal | null {
  if (url.protocol !== "https:" && url.protocol !== "http:") return "scheme";
  if (url.username || url.password) return "credentials";
  if (url.protocol === "http:" && !isLoopbackOrigin(url)) return "insecure";
  return null;
}

export function isLoopbackOrigin(url: URL): boolean {
  return LOOPBACK_HOSTS.includes(url.hostname);
}

/** An instance origin: HTTPS, or HTTP on loopback only; no credentials, path, query or fragment. */
export function configuredOrigin(value: string): string {
  const url = new URL(value);
  if (originRefusal(url) || url.pathname !== "/" || url.search || url.hash) {
    throw new Error(
      "Launcher origins require HTTPS (HTTP is allowed only on loopback).",
    );
  }
  return url.origin;
}

export type EnteredOrigin =
  | { ok: true; origin: string; loopback: boolean }
  | { ok: false; refusal: "invalid" | "credentials" | "scheme" }
  | { ok: false; refusal: "insecure"; origin: string };

/**
 * The origin of what a person typed: `host`, `host:port`, `https://host` or a panel URL with a
 * path. Anything after the origin is dropped. A bare host is HTTPS, or HTTP on loopback.
 */
export function enteredOrigin(input: string): EnteredOrigin {
  const text = input.trim();
  if (text === "" || /\s/.test(text)) return { ok: false, refusal: "invalid" };
  const scheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text);
  let url: URL;
  try {
    url = new URL(scheme ? text : `https://${text}`);
    if (!scheme && isLoopbackOrigin(url)) url = new URL(`http://${text}`);
  } catch {
    return { ok: false, refusal: "invalid" };
  }
  const refusal = originRefusal(url);
  if (refusal === "insecure") return { ok: false, refusal, origin: url.origin };
  return refusal
    ? { ok: false, refusal }
    : { ok: true, origin: url.origin, loopback: isLoopbackOrigin(url) };
}

/** The Online Sharing relay's agent endpoint, `host:port`. */
export function relayEndpoint(value: string): {
  host: string;
  port: number;
  text: string;
} {
  const match = /^([a-z\d.-]+):(\d{1,5})$/i.exec(value);
  const host = match?.[1]?.toLowerCase();
  const port = Number(match?.[2]);
  if (!host || port < 1 || port > 65535)
    throw new Error("The relay endpoint must be host:port.");
  return { host, port, text: `${host}:${String(port)}` };
}

export function serverUrl(origin: string, serverId: string): string {
  if (
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(serverId)
  ) {
    throw new Error("Invalid server id.");
  }
  return `${configuredOrigin(origin)}/workspace/servers/${serverId}/overview`;
}
