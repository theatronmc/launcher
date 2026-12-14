import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { SecretFile } from "launcher/main/platform/secret-file.ts";
import {
  LAUNCHER_PROTOCOL,
  type InstanceDiscovery,
} from "launcher/shared/core/instance-discovery.ts";

export interface SeenRequest {
  method: string;
  path: string;
  authorization: string | null;
  body: unknown;
}

/**
 * A Theatron instance on loopback, panel and API on one origin: it serves its discovery document
 * and enough of the auth API for a session to be restored, and records every request it sees.
 * Its tokens carry its `tag`, so a token that reaches the wrong instance is plain to see.
 */
export function fakeInstance(
  options: {
    tag: string;
    instanceId: string;
    relayEndpoint?: string | null;
    /** The plugin releases the discovery document lists; one by default. */
    pluginTargets?: InstanceDiscovery["plugin"]["targets"];
    /** The workspaces the account belongs to. */
    tenants?: unknown[];
    servers?: unknown[];
    /** The live builds `GET /api/tenants/plugin-releases` lists. */
    releases?: unknown[];
  },
) {
  const requests: SeenRequest[] = [];
  const held = new Map<string, Promise<void>>();
  let instanceId = options.instanceId;
  let declared: { panelOrigin: string; apiOrigin: string } | null = null;
  let pluginTargets = options.pluginTargets ?? [
    { minecraftVersion: "1.21.10", pluginVersion: "0.4.3" },
  ];
  let releases = options.releases ?? [];
  let server: ReturnType<typeof Bun.serve> | null = null;
  let port = 0;

  const json = (value: unknown, status = 200) =>
    Response.json(value, { status });

  const document = (origin: string): InstanceDiscovery => ({
    schemaVersion: "instance-discovery.v1",
    instanceId,
    panelOrigin: declared?.panelOrigin ?? origin,
    apiOrigin: declared?.apiOrigin ?? origin,
    launcherProtocol: { current: LAUNCHER_PROTOCOL, minimum: LAUNCHER_PROTOCOL },
    plugin: { targets: pluginTargets },
    trust: null,
    capabilities: {
      onlineSharing:
        options.relayEndpoint === null
          ? null
          : { relayEndpoint: options.relayEndpoint ?? `relay-${options.tag}.example:7443` },
    },
  });

  const tokens = () => ({
    accessToken: `access-${options.tag}`,
    refreshToken: `refresh-${options.tag}`,
    locale: "en",
  });

  const start = () => {
    server = Bun.serve({
      port,
      hostname: "127.0.0.1",
      async fetch(request) {
        const url = new URL(request.url);
        const text = await request.text();
        requests.push({
          method: request.method,
          path: url.pathname,
          authorization: request.headers.get("authorization"),
          body: text ? (JSON.parse(text) as unknown) : undefined,
        });
        await held.get(url.pathname);
        switch (url.pathname) {
          case "/.well-known/theatron-instance":
            return json(document(url.origin));
          case "/auth/refresh":
          case "/auth/oauth/desktop/exchange":
            return json(tokens());
          case "/auth/me":
            return json({ sub: `user-${options.tag}`, email: `${options.tag}@example.org`, role: "MEMBER" });
          case "/auth/me/profile":
            return json({ locale: "en" });
          case "/api/tenants":
            return json({
              items: options.tenants ?? [],
              total: (options.tenants ?? []).length,
            });
          case "/api/tenants/servers":
            return json({ data: options.servers ?? [], total: options.servers?.length ?? 0 });
          case "/api/tenants/server-links":
            return json({ data: [] });
          case "/api/tenants/plugin-releases":
            return json(releases);
          case "/auth/logout":
            return new Response(null, { status: 204 });
          default:
            return json({ error: "Not found" }, 404);
        }
      },
    });
    port = server.port ?? 0;
  };
  start();

  return {
    tag: options.tag,
    get origin() {
      return `http://127.0.0.1:${String(port)}`;
    },
    requests,
    /** Requests that carried a credential: a bearer token, or a refresh token in the body. */
    credentials(): string[] {
      return requests.flatMap((request) => {
        const seen: string[] = [];
        if (request.authorization) seen.push(request.authorization);
        const body = request.body as { refreshToken?: unknown } | undefined;
        if (typeof body?.refreshToken === "string") seen.push(body.refreshToken);
        return seen;
      });
    },
    /** Lists these plugin releases in its discovery document from now on. */
    lists(targets: InstanceDiscovery["plugin"]["targets"]) {
      pluginTargets = targets;
    },
    /** Serves these live builds as its plugin download catalog from now on. */
    serves(builds: unknown[]) {
      releases = builds;
    },
    /** Answers the same address as another instance from now on. */
    becomes(id: string) {
      instanceId = id;
    },
    /** Declares these origins in its document from now on, instead of its own. */
    declares(origins: { panelOrigin: string; apiOrigin: string }) {
      declared = origins;
    },
    /** Holds every request to `path` until the returned function is called. */
    hold(path: string): () => void {
      let release: () => void = () => undefined;
      held.set(
        path,
        new Promise<void>((resolve) => {
          release = resolve;
        }),
      );
      return () => {
        held.delete(path);
        release();
      };
    },
    /** Waits until a request to `path` has arrived. */
    async received(path: string): Promise<void> {
      while (!requests.some((request) => request.path === path))
        await Bun.sleep(5);
    },
    stop() {
      void server?.stop(true);
      server = null;
    },
    start,
  };
}

export type FakeInstance = ReturnType<typeof fakeInstance>;

/** A session file in clear text: what `secretFile` does without the OS's encryption. */
export function plainSecret(path: string): SecretFile {
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
    },
    async write(value) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, value);
    },
    async clear() {
      await rm(path, { force: true });
    },
  };
}
