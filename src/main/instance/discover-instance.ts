import {
  INSTANCE_DISCOVERY_PATH,
  INSTANCE_DISCOVERY_SCHEMA,
  isInstanceDiscovery,
  LAUNCHER_PROTOCOL,
  type InstanceDiscovery,
  type InstanceDiscoveryPluginTarget,
} from "launcher/shared/core/instance-discovery.ts";
import { isRecord } from "launcher/shared/core/guards.ts";
import type { DiscoveryProblem } from "launcher/main/instance/discovery-problem.ts";
import {
  enteredOrigin,
  originRefusal,
  relayEndpoint,
} from "launcher/main/instance/origins.ts";

/** The most a discovery document may weigh; a real one is a few hundred bytes. */
export const DISCOVERY_MAX_BYTES = 64 * 1024;
export const DISCOVERY_TIMEOUT_MS = 15_000;

/** An instance whose discovery document passed every check, with where it was found. */
export interface DiscoveredInstance extends InstanceDiscovery {
  /** The origin the person entered; equal to `panelOrigin`. */
  enteredOrigin: string;
  discoveredAt: string;
}

export type DiscoveryResult =
  | { ok: true; instance: DiscoveredInstance }
  | { ok: false; problem: DiscoveryProblem };

export interface DiscoveryDeps {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => Date;
  timeoutMs?: number;
  /** The protocol this launcher speaks; tests lower or raise it. */
  launcherProtocol?: number;
}

type Fetched =
  { ok: true; document: unknown } | { ok: false; problem: DiscoveryProblem };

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

/** One request for the discovery document at `origin`; any redirect is refused, never followed. */
async function fetchDocument(
  origin: string,
  { fetch: request = fetch, timeoutMs = DISCOVERY_TIMEOUT_MS }: DiscoveryDeps,
): Promise<Fetched> {
  const url = `${origin}${INSTANCE_DISCOVERY_PATH}`;
  const invalid = (detail: string): Fetched => ({
    ok: false,
    problem: { code: "invalid-document", origin, detail },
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
      return invalid("content type is not JSON");
    }
    const text = await readCapped(response);
    if (text === null) return invalid("body over the size limit");
    try {
      return { ok: true, document: JSON.parse(text) as unknown };
    } catch {
      return invalid("body is not JSON");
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

/** A document origin must be canonical and meet the HTTPS-or-loopback rule the entered one did. */
function declaredOriginProblem(
  origin: string,
  field: string,
  pageOrigin: string,
  enteredIsLoopback: boolean,
): DiscoveryProblem | null {
  if (!isCanonicalOrigin(origin))
    return {
      code: "invalid-document",
      origin: pageOrigin,
      detail: `${field} is not an origin`,
    };
  const url = new URL(origin);
  const refusal = originRefusal(url);
  if (refusal !== null || (url.protocol === "http:" && !enteredIsLoopback))
    return { code: "insecure-origin", origin };
  return null;
}

function validate(
  document: unknown,
  origin: string,
):
  | { ok: true; discovery: InstanceDiscovery }
  | { ok: false; problem: DiscoveryProblem } {
  if (
    isRecord(document) &&
    document.schemaVersion !== INSTANCE_DISCOVERY_SCHEMA
  ) {
    return {
      ok: false,
      problem: {
        code: "unsupported-schema",
        origin,
        schemaVersion:
          typeof document.schemaVersion === "string"
            ? document.schemaVersion
            : "",
      },
    };
  }
  if (!isInstanceDiscovery(document))
    return {
      ok: false,
      problem: {
        code: "invalid-document",
        origin,
        detail: "does not match the discovery document",
      },
    };
  return { ok: true, discovery: document };
}

/**
 * Finds the Theatron instance a person named and checks it is one this launcher can use. Nothing
 * is trusted beyond the entered origin: the document must name that same origin, and a separate API
 * origin must vouch for the same identity.
 */
export async function discoverInstance(
  input: string,
  deps: DiscoveryDeps = {},
): Promise<DiscoveryResult> {
  const entered = enteredOrigin(input);
  if (!entered.ok) {
    switch (entered.refusal) {
      case "invalid":
        return { ok: false, problem: { code: "invalid-address" } };
      case "credentials":
        return { ok: false, problem: { code: "credentials-in-address" } };
      case "scheme":
        return { ok: false, problem: { code: "unsupported-scheme" } };
      case "insecure":
        return {
          ok: false,
          problem: { code: "insecure-origin", origin: entered.origin },
        };
    }
  }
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

  for (const [field, value] of [
    ["panelOrigin", discovery.panelOrigin],
    ["apiOrigin", discovery.apiOrigin],
  ] as const) {
    const problem = declaredOriginProblem(value, field, origin, loopback);
    if (problem) return fail(problem);
  }
  if (discovery.panelOrigin !== origin)
    return fail({
      code: "origin-mismatch",
      entered: origin,
      declared: discovery.panelOrigin,
    });

  const { current, minimum } = discovery.launcherProtocol;
  const protocol = deps.launcherProtocol ?? LAUNCHER_PROTOCOL;
  if (protocol < minimum) return fail({ code: "launcher-too-old", minimum });
  if (protocol > current) return fail({ code: "instance-too-old", origin });

  if (discovery.plugin.targets.length === 0)
    return fail({ code: "no-plugin-target", origin });

  const sharing = discovery.capabilities.onlineSharing;
  if (sharing) {
    try {
      relayEndpoint(sharing.relayEndpoint);
    } catch {
      return fail({
        code: "invalid-document",
        origin,
        detail: "relayEndpoint is not host:port",
      });
    }
  }

  if (discovery.apiOrigin !== origin) {
    const api = await fetchDocument(discovery.apiOrigin, deps);
    if (!api.ok) return fail(api.problem);
    const vouched = validate(api.document, discovery.apiOrigin);
    if (!vouched.ok) return fail(vouched.problem);
    const other = vouched.discovery;
    if (
      other.instanceId !== discovery.instanceId ||
      other.panelOrigin !== discovery.panelOrigin ||
      other.apiOrigin !== discovery.apiOrigin
    )
      return fail({ code: "identity-mismatch", origin: discovery.apiOrigin });
  }

  return {
    ok: true,
    instance: {
      ...discovery,
      enteredOrigin: origin,
      discoveredAt: (deps.now?.() ?? new Date()).toISOString(),
    },
  };
}

/** The plugin release a server of `minecraftVersion` should use, or the reason there is none. */
export function pluginTargetFor(
  instance: Pick<DiscoveredInstance, "plugin">,
  minecraftVersion: string,
):
  | { ok: true; target: InstanceDiscoveryPluginTarget }
  | { ok: false; problem: DiscoveryProblem } {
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
