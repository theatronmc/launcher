import { afterEach, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { freePort } from "launcher-test/fixtures/net.ts";
import {
  DISCOVERY_MAX_BYTES,
  discoverInstance,
  pluginTargetFor,
  type DiscoveryResult,
} from "launcher/main/instance/discover-instance.ts";
import type { DiscoveryProblem } from "launcher/main/instance/discovery-problem.ts";
import {
  LAUNCHER_PROTOCOL,
  type InstanceDiscovery,
} from "launcher/shared/core/instance-discovery.ts";

const tlsFile = (name: string) =>
  readFileSync(
    new URL(`./fixtures/relay-tls/${name}`, import.meta.url),
    "utf8",
  );

const INSTANCE_ID = "3f2b8c1e-7a4d-4e59-9b0a-5d6c1f8e2a47";

function documentFor(
  panelOrigin: string,
  apiOrigin = panelOrigin,
  patch: Partial<InstanceDiscovery> = {},
): InstanceDiscovery {
  return {
    schemaVersion: "instance-discovery.v1",
    instanceId: INSTANCE_ID,
    panelOrigin,
    apiOrigin,
    launcherProtocol: {
      current: LAUNCHER_PROTOCOL,
      minimum: LAUNCHER_PROTOCOL,
    },
    plugin: {
      targets: [{ minecraftVersion: "1.21.10", pluginVersion: "0.4.3" }],
    },
    trust: { rootFingerprint: "ab".repeat(32) },
    capabilities: {
      onlineSharing: { relayEndpoint: "relay.example.org:7443" },
    },
    ...patch,
  };
}

type Handler = (request: Request) => Response | Promise<Response>;

const servers: { stop(force: boolean): void }[] = [];
afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function serve(handler: Handler, tls = false): string {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    ...(tls && { tls: { key: tlsFile("key.pem"), cert: tlsFile("cert.pem") } }),
    fetch: handler,
  });
  servers.push(server);
  return `${tls ? "https" : "http"}://127.0.0.1:${String(server.port)}`;
}

/** A server that answers with the document `build` makes once its own origin is known. */
function instance(
  build: (origin: string) => unknown = (origin) => documentFor(origin),
): { origin: string; hits: () => number } {
  let hits = 0;
  const served: { body?: unknown } = {};
  const origin = serve((request) => {
    hits++;
    expect(new URL(request.url).pathname).toBe(
      "/.well-known/theatron-instance",
    );
    return Response.json(served.body);
  });
  served.body = build(origin);
  return { origin, hits: () => hits };
}

function problemOf(result: DiscoveryResult): DiscoveryProblem {
  if (result.ok) throw new Error("expected a refusal");
  return result.problem;
}

describe("discoverInstance accepts", () => {
  test("an instance whose panel and API share an origin", async () => {
    const { origin, hits } = instance();
    const result = await discoverInstance(origin, {
      now: () => new Date("2026-11-18T10:00:00.000Z"),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.instance).toMatchObject({
      instanceId: INSTANCE_ID,
      panelOrigin: origin,
      discoveredAt: "2026-11-18T10:00:00.000Z",
    });
    expect(hits()).toBe(1);
  });

  test("a development instance on loopback HTTP that lists no verified plugin yet", async () => {
    const { origin } = instance((o) =>
      documentFor(o, o, { plugin: { targets: [] } }),
    );
    const result = await discoverInstance(origin);
    expect(result.ok && result.instance.plugin.targets).toEqual([]);
  });

  test("a panel URL with a path, keeping only its origin", async () => {
    const { origin } = instance();
    const result = await discoverInstance(
      `${origin}/workspace/servers/x?y=1#z`,
    );
    expect(result.ok && result.instance.panelOrigin).toBe(origin);
  });

  test("a bare loopback host and port", async () => {
    const { origin } = instance();
    const result = await discoverInstance(origin.replace("http://", ""));
    expect(result.ok).toBe(true);
  });

  test("a separate API origin that vouches for the same instance", async () => {
    let panelOrigin = "";
    const api = serve(() => Response.json(documentFor(panelOrigin, apiOrigin)));
    const apiOrigin = api;
    const panel = instance((origin) => {
      panelOrigin = origin;
      return documentFor(origin, apiOrigin);
    });
    const result = await discoverInstance(panel.origin);
    expect(result.ok && result.instance.apiOrigin).toBe(apiOrigin);
    expect(panel.hits()).toBe(1);
  });
});

describe("discoverInstance accepts the API origin as entered", () => {
  test("when the panel vouches for the same document", async () => {
    let panelOrigin = "";
    let apiOrigin = "";
    const panel = serve(() =>
      Response.json(documentFor(panelOrigin, apiOrigin)),
    );
    const api = serve(() => Response.json(documentFor(panelOrigin, apiOrigin)));
    panelOrigin = panel;
    apiOrigin = api;
    const result = await discoverInstance(api);
    expect(result.ok && result.instance.apiOrigin).toBe(api);
    expect(result.ok && result.instance.panelOrigin).toBe(panel);
  });

  test("not when the panel serves a differing document", async () => {
    let panelOrigin = "";
    let apiOrigin = "";
    const panel = serve(() =>
      Response.json(documentFor(panelOrigin, apiOrigin, { trust: null })),
    );
    const api = serve(() => Response.json(documentFor(panelOrigin, apiOrigin)));
    panelOrigin = panel;
    apiOrigin = api;
    expect(problemOf(await discoverInstance(api))).toEqual({
      code: "identity-mismatch",
      origin: panel,
    });
  });
});

describe("discoverInstance refuses", () => {
  test.each([
    ["", "invalid-address"],
    ["not a host", "invalid-address"],
    ["ftp://example.org", "unsupported-scheme"],
    ["https://user:secret@example.org", "credentials-in-address"],
    ["http://example.org", "insecure-origin"],
  ] as const)("the address %j as %s without a request", async (input, code) => {
    let requests = 0;
    const result = await discoverInstance(input, {
      fetch: () => {
        requests++;
        return Promise.reject(new Error("no request expected"));
      },
    });
    expect(problemOf(result).code).toBe(code);
    expect(requests).toBe(0);
  });

  test("a redirect to another host, without following it", async () => {
    const target = instance();
    const origin = serve(() => Response.redirect(`${target.origin}/x`, 302));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "redirected",
      origin,
      location: target.origin,
    });
    expect(target.hits()).toBe(0);
  });

  test("a redirect to the same host", async () => {
    const origin = serve((request) =>
      Response.redirect(new URL("/elsewhere", request.url), 308),
    );
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "redirected",
      origin,
      location: origin,
    });
  });

  test("a self-signed certificate", async () => {
    const origin = serve(() => Response.json(documentFor("https://x")), true);
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "tls",
      origin,
    });
  });

  test("a closed port as unreachable", async () => {
    const origin = `http://127.0.0.1:${String(await freePort())}`;
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "unreachable",
      origin,
    });
  });

  test("a server that never answers as a timeout", async () => {
    const origin = serve(() => new Promise<Response>(() => undefined));
    expect(
      problemOf(await discoverInstance(origin, { timeoutMs: 150 })),
    ).toEqual({ code: "timeout", origin });
  });

  test("a body that stalls mid-way as a timeout", async () => {
    const origin = serve(
      () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("{"));
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    expect(
      problemOf(await discoverInstance(origin, { timeoutMs: 150 })).code,
    ).toBe("timeout");
  });

  test("a 404 as not a Theatron instance", async () => {
    const origin = serve(() => new Response("nope", { status: 404 }));
    expect(problemOf(await discoverInstance(origin)).code).toBe("not-theatron");
  });

  test("another error status", async () => {
    const origin = serve(() => new Response("", { status: 503 }));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "http-error",
      origin,
      status: 503,
    });
  });

  test("a body that is not JSON content", async () => {
    const origin = serve(
      () =>
        new Response(JSON.stringify(documentFor("x")), {
          headers: { "content-type": "text/html" },
        }),
    );
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("JSON content that does not parse", async () => {
    const origin = serve(
      () =>
        new Response("{", { headers: { "content-type": "application/json" } }),
    );
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("an oversize body with a declared length", async () => {
    const origin = serve(() =>
      Response.json({ pad: "x".repeat(DISCOVERY_MAX_BYTES) }),
    );
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("an oversize body streamed without a length", async () => {
    const chunk = new TextEncoder().encode("x".repeat(8 * 1024));
    const origin = serve(
      () =>
        new Response(
          new ReadableStream({
            async pull(controller) {
              await Bun.sleep(1);
              controller.enqueue(chunk);
            },
          }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("an extra field", async () => {
    const { origin } = instance((o) => ({ ...documentFor(o), extra: true }));
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("an unknown schema version", async () => {
    const { origin } = instance((o) => ({
      ...documentFor(o),
      schemaVersion: "instance-discovery.v2",
    }));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "unsupported-schema",
      origin,
    });
  });

  test("a panel origin other than the one entered", async () => {
    const { origin } = instance(() => documentFor("https://other.example.org"));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "origin-mismatch",
      entered: origin,
      declared: "https://other.example.org",
    });
  });

  test("a declared origin that is not canonical", async () => {
    const { origin } = instance((o) => documentFor(o, `${o}/api`));
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });

  test("a non-loopback http API origin even from a loopback panel", async () => {
    const { origin } = instance((o) => documentFor(o, "http://example.org"));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "insecure-origin",
      origin: "http://example.org",
    });
  });

  test("an API origin that describes a different instance", async () => {
    const other = serve(() =>
      Response.json(
        documentFor("http://127.0.0.1:1", "http://127.0.0.1:2", {
          instanceId: "00000000-0000-4000-8000-000000000000",
        }),
      ),
    );
    const { origin } = instance((o) => documentFor(o, other));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "identity-mismatch",
      origin: other,
    });
  });

  test("an API origin serving a document with another trust root", async () => {
    const other = serve(() =>
      Response.json(
        documentFor(panelOrigin, other, {
          trust: { rootFingerprint: "cd".repeat(32) },
        }),
      ),
    );
    let panelOrigin = "";
    const { origin } = instance((o) => {
      panelOrigin = o;
      return documentFor(o, other);
    });
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "identity-mismatch",
      origin: other,
    });
  });

  test("an API origin serving a document with other plugin targets", async () => {
    const other = serve(() =>
      Response.json(
        documentFor(panelOrigin, other, {
          plugin: {
            targets: [{ minecraftVersion: "1.21.10", pluginVersion: "9.9.9" }],
          },
        }),
      ),
    );
    let panelOrigin = "";
    const { origin } = instance((o) => {
      panelOrigin = o;
      return documentFor(o, other);
    });
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "identity-mismatch",
      origin: other,
    });
  });

  test("an API origin that cannot be reached", async () => {
    const closed = `http://127.0.0.1:${String(await freePort())}`;
    const { origin } = instance((o) => documentFor(o, closed));
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "unreachable",
      origin: closed,
    });
  });

  test("an API origin that redirects", async () => {
    const api = serve(() => Response.redirect("https://example.org", 301));
    const { origin } = instance((o) => documentFor(o, api));
    expect(problemOf(await discoverInstance(origin)).code).toBe("redirected");
  });

  test("a launcher older than the instance requires", async () => {
    const { origin } = instance((o) =>
      documentFor(o, o, {
        launcherProtocol: {
          current: LAUNCHER_PROTOCOL + 2,
          minimum: LAUNCHER_PROTOCOL + 1,
        },
      }),
    );
    expect(problemOf(await discoverInstance(origin))).toEqual({
      code: "launcher-too-old",
      minimum: LAUNCHER_PROTOCOL + 1,
    });
  });

  test("an instance older than the launcher speaks", async () => {
    const { origin } = instance();
    expect(
      problemOf(await discoverInstance(origin, { launcherProtocol: 2 })),
    ).toEqual({ code: "instance-too-old", origin });
  });

  test("a secure instance with no plugin targets", async () => {
    const origin = "https://theatron.example.org";
    const result = await discoverInstance(origin, {
      fetch: () =>
        Promise.resolve(
          Response.json(
            documentFor(origin, origin, { plugin: { targets: [] } }),
          ),
        ),
    });
    expect(problemOf(result)).toEqual({
      code: "no-plugin-target",
      origin,
    });
  });

  test("a relay endpoint that is not host:port", async () => {
    const { origin } = instance((o) =>
      documentFor(o, o, {
        capabilities: { onlineSharing: { relayEndpoint: "relay.example.org" } },
      }),
    );
    expect(problemOf(await discoverInstance(origin)).code).toBe(
      "invalid-document",
    );
  });
});

describe("pluginTargetFor", () => {
  const discovered = { plugin: documentFor("x").plugin };

  test("returns the target for a version", () => {
    expect(pluginTargetFor(discovered, "1.21.10")).toEqual({
      ok: true,
      target: { minecraftVersion: "1.21.10", pluginVersion: "0.4.3" },
    });
  });

  test("names the version nothing was verified for", () => {
    expect(pluginTargetFor(discovered, "1.8")).toEqual({
      ok: false,
      problem: { code: "missing-plugin-target", minecraftVersion: "1.8" },
    });
  });
});
