const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/** An instance origin: HTTPS, or HTTP on loopback only; no credentials, path, query or fragment. */
export function configuredOrigin(value: string): string {
  const url = new URL(value);
  const local = LOOPBACK_HOSTS.includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && local)) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "Launcher origins require HTTPS (HTTP is allowed only on loopback).",
    );
  }
  return url.origin;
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
