import {
  INSTANCE_DISCOVERY_PATH,
  INSTANCE_DISCOVERY_SCHEMA,
  isInstanceDiscovery,
  LAUNCHER_PROTOCOL,
  type InstanceDiscovery,
  type InstanceDiscoveryPluginTarget,
} from "launcher/shared/core/instance-discovery.ts";
import { isRecord } from "launcher/shared/core/guards.ts";
import type {
  DiscoveryOutcome,
  DiscoveryProblem,
} from "launcher/main/instance/discovery-problem.ts";
import {
  enteredOrigin,
  isLoopbackHttp,
  isRelayEndpoint,
  originProblem,
} from "launcher/main/instance/origins.ts";

/** The most a discovery document may weigh; a real one is a few hundred bytes. */
export const DISCOVERY_MAX_BYTES = 64 * 1024;
const DISCOVERY_TIMEOUT_MS = 15_000;

/** An instance whose discovery document passed every check, with where it was found. */
export interface DiscoveredInstance extends InstanceDiscovery {
  discoveredAt: string;
}

export type DiscoveryResult = DiscoveryOutcome<{
  instance: DiscoveredInstance;
}>;

export interface DiscoveryDeps {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => Date;
  timeoutMs?: number;
  /** The protocol this launcher speaks; tests lower or raise it. */
  launcherProtocol?: number;
}

type Fetched = DiscoveryOutcome<{ document: unknown }>;

const TLS_CODE =
  /^(CERT_|ERR_TLS_|ERR_SSL_)|SELF_SIGNED_CERT|UNABLE_TO_(VERIFY_LEAF_SIGNATURE|GET_ISSUER_CERT)|HOSTNAME_MISMATCH|ERROR_IN_CERT/;

function causeCodes(error: unknown): string[] {
  const codes: string[] = [];
  for (let depth = 0; isRecord(error) && depth < 5; depth++) {
    if (typeof error.code === "string") codes.push(error.code);
    error = error.cause;
  }
  return codes;
}

function isTimeout(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

function originOf(location: string | null, base: string): string | null {
  if (location === null) return null;
  try {
    return new URL(location, base).origin;
  } catch {
    return null;
  }
}

async function readCapped(response: Response): Promise<string | null> {
  const declared = Number(response.headers.get("content-length"));
  if (declared > DISCOVERY_MAX_BYTES) {
    await response.body?.cancel();
    return null;
  }
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > DISCOVERY_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

/** One request for the discovery document at `origin`. Every redirect is refused, including to the same origin. */
async function fetchDocument(
  origin: string,
  { fetch: request = fetch, timeoutMs = DISCOVERY_TIMEOUT_MS }: DiscoveryDeps,
): Promise<Fetched> {
  const url = `${origin}${INSTANCE_DISCOVERY_PATH}`;
  const invalid = (): Fetched => ({
    ok: false,
    problem: { code: "invalid-document", origin },
  });
  try {
    const response = await request(url, {
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (
      response.type === "opaqueredirect" ||
      (response.status >= 300 && response.status < 400)
    ) {
      await response.body?.cancel();
      return {
        ok: false,
        problem: {
          code: "redirected",
          origin,
          location: originOf(response.headers.get("location"), url),
        },
      };
    }
    if (response.status !== 200) {
      await response.body?.cancel();
      return {
        ok: false,
        problem:
          response.status === 404
            ? { code: "not-theatron", origin }
            : { code: "http-error", origin, status: response.status },
      };
    }
    if (
      !(response.headers.get("content-type") ?? "")
        .toLowerCase()
        .startsWith("application/json")
    ) {
      await response.body?.cancel();
      return invalid();
    }
    const text = await readCapped(response);
    if (text === null) return invalid();
    try {
      return { ok: true, document: JSON.parse(text) as unknown };
    } catch {
      return invalid();
    }
  } catch (error) {
    if (isTimeout(error))
      return { ok: false, problem: { code: "timeout", origin } };
    const tls = causeCodes(error).some((code) => TLS_CODE.test(code));
    return {
      ok: false,
      problem: { code: tls ? "tls" : "unreachable", origin },
    };
  }
}

function isCanonicalOrigin(value: string): boolean {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

function declaredOriginProblem(
  origin: string,
  pageOrigin: string,
  enteredIsLoopback: boolean,
): DiscoveryProblem | null {
  if (!isCanonicalOrigin(origin))
    return { code: "invalid-document", origin: pageOrigin };
  const url = new URL(origin);
  return (
    originProblem(url) ??
    (url.protocol === "http:" && !enteredIsLoopback
      ? { code: "insecure-origin", origin }
      : null)
  );
}

function validate(
  document: unknown,
  origin: string,
): DiscoveryOutcome<{ discovery: InstanceDiscovery }> {
  if (
    isRecord(document) &&
    document.schemaVersion !== INSTANCE_DISCOVERY_SCHEMA
  )
    return { ok: false, problem: { code: "unsupported-schema", origin } };
  if (!isInstanceDiscovery(document))
    return { ok: false, problem: { code: "invalid-document", origin } };
  return { ok: true, discovery: document };
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    isRecord(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : item,
  );
}

/**
 * Finds the Theatron instance a person named and checks it is one this launcher can use. Nothing
 * is trusted beyond the entered origin: it must be the panel or the API origin the document
 * declares, and the other of the two must serve an identical document.
 */
export async function discoverInstance(
  input: string,
  deps: DiscoveryDeps = {},
): Promise<DiscoveryResult> {
  const entered = enteredOrigin(input);
  if (!entered.ok) return entered;
  const { origin, loopback } = entered;
  const fail = (problem: DiscoveryProblem): DiscoveryResult => ({
    ok: false,
    problem,
  });

  const fetched = await fetchDocument(origin, deps);
  if (!fetched.ok) return fail(fetched.problem);
  const checked = validate(fetched.document, origin);
  if (!checked.ok) return fail(checked.problem);
  const { discovery } = checked;

  for (const declared of [discovery.panelOrigin, discovery.apiOrigin]) {
    const problem = declaredOriginProblem(declared, origin, loopback);
    if (problem) return fail(problem);
  }
  if (origin !== discovery.panelOrigin && origin !== discovery.apiOrigin)
    return fail({
      code: "origin-mismatch",
      entered: origin,
      declared: discovery.panelOrigin,
    });

  const { current, minimum } = discovery.launcherProtocol;
  const protocol = deps.launcherProtocol ?? LAUNCHER_PROTOCOL;
  if (protocol < minimum) return fail({ code: "launcher-too-old", minimum });
  if (protocol > current) return fail({ code: "instance-too-old", origin });

  if (
    discovery.plugin.targets.length === 0 &&
    !isLoopbackHttp(discovery.apiOrigin)
  )
    return fail({ code: "no-plugin-target", origin });

  const sharing = discovery.capabilities.onlineSharing;
  if (sharing && !isRelayEndpoint(sharing.relayEndpoint))
    return fail({ code: "invalid-document", origin });

  if (discovery.apiOrigin !== discovery.panelOrigin) {
    const otherOrigin =
      origin === discovery.panelOrigin
        ? discovery.apiOrigin
        : discovery.panelOrigin;
    const other = await fetchDocument(otherOrigin, deps);
    if (!other.ok) return fail(other.problem);
    const vouched = validate(other.document, otherOrigin);
    if (!vouched.ok) return fail(vouched.problem);
    if (canonicalJson(vouched.discovery) !== canonicalJson(discovery))
      return fail({ code: "identity-mismatch", origin: otherOrigin });
  }

  return {
    ok: true,
    instance: {
      ...discovery,
      discoveredAt: (deps.now?.() ?? new Date()).toISOString(),
    },
  };
}

/** The plugin release a server of `minecraftVersion` should use, or the reason there is none. */
export function pluginTargetFor(
  instance: Pick<DiscoveredInstance, "plugin">,
  minecraftVersion: string,
): DiscoveryOutcome<{ target: InstanceDiscoveryPluginTarget }> {
  const target = instance.plugin.targets.find(
    (candidate) => candidate.minecraftVersion === minecraftVersion,
  );
  return target
    ? { ok: true, target }
    : {
        ok: false,
        problem: { code: "missing-plugin-target", minecraftVersion },
      };
}
