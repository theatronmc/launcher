import { spawn, spawnSync } from "node:child_process";
import { createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { PublicAddressTokenResponse } from "launcher/shared/core/public-address.ts";
import { freePort } from "launcher-test/fixtures/net.ts";
import { owned, RUN_ID, RUN_LABEL } from "launcher-test/fixtures/owned-resources.ts";

export const CORE_DIR = resolve(
  process.env.THEATRON_CORE_DIR ??
    resolve(import.meta.dirname, "../../../theatron"),
);
const ENGINE_DIR = join(CORE_DIR, "apps/engine");

/** What stops engines from starting: a core checkout with its dependencies installed, and Docker. */
export function coreEngineMissing(): string[] {
  const missing: string[] = [];
  if (!existsSync(join(ENGINE_DIR, "src/entrypoints/api/main.ts")))
    missing.push(`a core checkout at ${CORE_DIR} (set THEATRON_CORE_DIR)`);
  else if (!existsSync(join(CORE_DIR, "node_modules")))
    missing.push(
      `the core checkout's dependencies (run bun install --frozen-lockfile in ${CORE_DIR})`,
    );
  if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0)
    missing.push("a running Docker daemon");
  return missing;
}

function docker(...args: string[]): string {
  const run = spawnSync("docker", args, { encoding: "utf8" });
  if (run.status !== 0)
    throw new Error(`docker ${args.join(" ")}: ${run.stderr}`);
  return run.stdout.trim();
}

/**
 * One throwaway Postgres container, labelled with the run, holding a database per engine.
 * `remove()` deletes it by the name it was created under, with its volumes.
 */
export async function postgresContainer() {
  const name = `theatron-conformance-postgres-${RUN_ID}`;
  const password = randomBytes(12).toString("hex");
  const remove = await owned.start(name, [
    "--label",
    "com.theatronmc.conformance=online-sharing",
    "--label",
    RUN_LABEL,
    "-p",
    "127.0.0.1::5432",
    "-e",
    `POSTGRES_PASSWORD=${password}`,
    "postgres:16-alpine",
  ]);
  let port: number;
  try {
    port = Number(/:(\d+)$/.exec(docker("port", name, "5432/tcp"))?.[1]);
    const deadline = Date.now() + 60_000;
    while (
      spawnSync("docker", [
        "exec",
        name,
        "pg_isready",
        "-h",
        "127.0.0.1",
        "-U",
        "postgres",
      ]).status !== 0
    ) {
      if (Date.now() > deadline) throw new Error(`${name} was not ready`);
      await new Promise((wake) => setTimeout(wake, 500));
    }
  } catch (error) {
    remove();
    throw error;
  }
  return {
    name,
    database(database: string): string {
      docker("exec", name, "createdb", "-U", "postgres", database);
      return `postgres://postgres:${password}@127.0.0.1:${String(port)}/${database}`;
    },
    remove,
  };
}

/** The committed config with this engine's issuer and Online Sharing settings; it replaces the file wholesale. */
async function engineConfig(options: {
  issuer: string;
  baseDomain: string;
  relayEndpoint: string;
  bedrockPort: number;
}): Promise<string> {
  let text = await readFile(join(ENGINE_DIR, "config/config.yml"), "utf8");
  const replace = (pattern: RegExp, value: string) => {
    if (!pattern.test(text))
      throw new Error(`The core config no longer matches ${String(pattern)}`);
    text = text.replace(pattern, value);
  };
  replace(/^( {2}issuer: ).*$/m, `$1"${options.issuer}"`);
  replace(/^( {2}baseDomain: ).*$/m, `$1"${options.baseDomain}"`);
  replace(/^( {2}relayEndpoint: ).*$/m, `$1"${options.relayEndpoint}"`);
  replace(
    /^( {2}bedrockPorts:\n {4}from: ).*\n( {4}to: ).*$/m,
    `$1${String(options.bedrockPort)}\n$2${String(options.bedrockPort)}`,
  );
  return text;
}

/** `token`'s claims with `changes` applied, signed RS256 with `privateKeyPem`. */
export function resign(
  token: string,
  privateKeyPem: string,
  changes: Record<string, unknown>,
): string {
  const [header, payload] = token.split(".");
  const claims = JSON.parse(
    Buffer.from(payload, "base64url").toString("utf8"),
  ) as Record<string, unknown>;
  const input = `${header}.${Buffer.from(
    JSON.stringify({ ...claims, ...changes }),
  ).toString("base64url")}`;
  return `${input}.${createSign("RSA-SHA256").update(input).sign(privateKeyPem).toString("base64url")}`;
}

/** A token's claims, unverified. */
export function claimsOf(token: string): Record<string, unknown> {
  return JSON.parse(
    Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
  ) as Record<string, unknown>;
}

export class EngineError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`${path}: ${String(status)}`);
  }
}

export interface CoreEngine {
  origin: string;
  issuer: string;
  baseDomain: string;
  publicKeyPem: string;
  /** The engine's signing key, for tokens the engine would not issue. */
  privateKeyPem: string;
  /** The first operator, owner of the workspace `tenantId`. */
  owner: { email: string; password: string };
  tenantId: string;
  createServer(name: string, bedrockSupport?: boolean): Promise<string>;
  /** `POST /api/tenants/servers/:id/public-address-token`, as the owner of `tenantId`. */
  publicAddressToken(
    serverId: string,
    tenantId?: string,
  ): Promise<PublicAddressTokenResponse>;
  /** A token from the endpoint, re-signed with this engine's key to live `lifetimeSeconds` from now. */
  shortLivedToken(
    serverId: string,
    lifetimeSeconds: number,
  ): Promise<PublicAddressTokenResponse>;
  stop(): Promise<void>;
}

/**
 * A core engine from the checkout at `CORE_DIR`, started as a self-hoster would in development:
 * its own database, RS256 key pair, issuer and relay settings, an ephemeral instance trust root, and
 * the first operator created through the setup link the engine logs at boot.
 */
export async function startCoreEngine(options: {
  databaseUri: string;
  issuer: string;
  baseDomain: string;
  relayEndpoint: string;
  bedrockPort: number;
}): Promise<CoreEngine> {
  if (existsSync(join(ENGINE_DIR, ".env")))
    throw new Error(
      `${join(ENGINE_DIR, ".env")} exists and the engine would read it. Move it aside to run this suite.`,
    );
  const directory = await mkdtemp(join(tmpdir(), "conformance-engine-"));
  const removeDirectory = owned.directory(directory);
  const keys = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  await writeFile(join(directory, "jwt.key"), keys.privateKey, {
    mode: 0o600,
  });
  await writeFile(join(directory, "jwt.key.pub"), keys.publicKey);
  await writeFile(join(directory, "config.yml"), await engineConfig(options));

  const port = await freePort();
  const origin = `http://127.0.0.1:${String(port)}`;
  const child = spawn(
    process.execPath,
    ["src/entrypoints/api/main.ts"],
    {
      cwd: ENGINE_DIR,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        NODE_ENV: "development",
        THEATRON_PROFILE: "core",
        PORT: String(port),
        LOG_LEVEL: "info",
        CONFIG_FILE: join(directory, "config.yml"),
        THEATRON_PUBLIC_URL: origin,
        DATABASE_URI: options.databaseUri,
        JWT_PRIVATE_KEY_FILE: join(directory, "jwt.key"),
        JWT_PUBLIC_KEY_FILE: join(directory, "jwt.key.pub"),
        INSTANCE_TRUST_DEV_EPHEMERAL: "true",
      },
    },
  );
  const releasePid = owned.pid(child.pid);
  const kill = () => {
    if (child.exitCode === null) child.kill("SIGKILL");
    releasePid();
  };
  const abandon = (error: unknown): never => {
    kill();
    removeDirectory();
    throw error;
  };
  let output = "";
  const booted = new Promise<string>((ready, failed) => {
    const timer = setTimeout(() => {
      failed(new Error(`The engine did not start in time:\n${output.slice(-4000)}`));
    }, 180_000);
    const read = (data: Buffer) => {
      output += data.toString();
      const token = /setup\?token=([A-Za-z0-9_-]+)/.exec(output)?.[1];
      if (token && output.includes("Engine running")) {
        clearTimeout(timer);
        ready(token);
      }
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.once("exit", () => {
      clearTimeout(timer);
      failed(new Error(`The engine exited:\n${output.slice(-4000)}`));
    });
  });
  const setupToken = await booted.catch(abandon);

  const owner = {
    email: `owner@${options.baseDomain}`,
    password: randomBytes(12).toString("hex"),
  };
  const call = async <T>(
    path: string,
    init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> => {
    const response = await fetch(`${origin}${path}`, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: { "Content-Type": "application/json", ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    });
    if (!response.ok) throw new EngineError(response.status, path);
    return (await response.json()) as T;
  };
  const { workspaceId } = await call<{ workspaceId: string }>("/api/setup", {
    body: {
      token: setupToken,
      ...owner,
      name: "Conformance Owner",
      workspaceName: "Conformance",
    },
  }).catch(abandon);
  let accessToken = "";
  const signIn = async () => {
    ({ accessToken } = await call<{ accessToken: string }>("/auth/login", {
      body: owner,
    }));
  };
  await signIn().catch(abandon);
  /** As the owner; a lapsed access token is renewed once by signing in again. */
  const api = async <T>(
    path: string,
    init: { method?: string; body?: unknown } = {},
    tenantId = workspaceId,
  ): Promise<T> => {
    const attempt = () =>
      call<T>(path, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "X-Tenant-Id": tenantId,
        },
      });
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof EngineError) || error.status !== 401) throw error;
      await signIn();
      return attempt();
    }
  };

  const publicAddressToken = (serverId: string, tenantId?: string) =>
    api<PublicAddressTokenResponse>(
      `/api/tenants/servers/${serverId}/public-address-token`,
      { body: {} },
      tenantId,
    );

  return {
    origin,
    issuer: options.issuer,
    baseDomain: options.baseDomain,
    publicKeyPem: keys.publicKey,
    privateKeyPem: keys.privateKey,
    owner,
    tenantId: workspaceId,
    async createServer(name, bedrockSupport = false) {
      const { id } = await api<{ id: string }>("/api/tenants/servers", {
        body: { name },
      });
      if (bedrockSupport) {
        const { updatedAt } = await api<{ updatedAt: string }>(
          `/api/tenants/servers/${id}`,
        );
        await api(`/api/tenants/servers/${id}`, {
          method: "PATCH",
          body: { bedrockSupport, expectedUpdatedAt: updatedAt },
        });
      }
      return id;
    },
    publicAddressToken,
    async shortLivedToken(serverId, lifetimeSeconds) {
      const issued = await publicAddressToken(serverId);
      const iat = Math.floor(Date.now() / 1000);
      return {
        ...issued,
        token: resign(issued.token, keys.privateKey, {
          iat,
          exp: iat + lifetimeSeconds,
        }),
        expiresAt: new Date((iat + lifetimeSeconds) * 1000).toISOString(),
      };
    },
    async stop() {
      if (child.exitCode === null) {
        const exited = new Promise((done) => child.once("exit", done));
        child.kill("SIGTERM");
        await Promise.race([
          exited,
          new Promise((wake) => setTimeout(wake, 15_000)),
        ]);
      }
      kill();
      removeDirectory();
    },
  };
}
