import type { Session } from "launcher/shared/core/auth.ts";
import { configuredOrigin } from "launcher/main/instance/origins.ts";
import { errorCode, log } from "launcher/main/platform/logger.ts";
import {
  ApiError,
  engineMessage,
  TransportError,
} from "launcher/main/account/api-errors.ts";

export interface RequestOptions {
  retry?: boolean;
  method?: "PATCH" | "PUT";
}

export type ApiRequest = <T>(
  path: string,
  body?: unknown,
  tenantId?: string,
  options?: RequestOptions,
) => Promise<T>;

/** The instance's HTTP API with the current session's bearer token. */
export class ApiTransport {
  tokens: Session | null = null;
  private readonly origin: string;

  /** `refresh` renews `tokens` after a 401 so the request can be repeated once. */
  constructor(
    apiOrigin: string,
    private readonly refresh: (refreshToken: string) => Promise<void>,
  ) {
    this.origin = configuredOrigin(apiOrigin);
  }

  readonly request: ApiRequest = async <T>(
    path: string,
    body?: unknown,
    tenantId?: string,
    { retry = true, method }: RequestOptions = {},
  ): Promise<T> => {
    const headers: Record<string, string> = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (this.tokens)
      headers.Authorization = `Bearer ${this.tokens.accessToken}`;
    if (tenantId) headers["X-Tenant-Id"] = tenantId;
    const started = Date.now();
    const route = path.split("?")[0];
    const response = await fetch(`${this.origin}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    }).catch((error: unknown) => {
      // DNS, TLS, proxy and timeout all surface as "unreachable"; the log keeps which.
      log.onChange(
        "api:reachability",
        errorCode(error) ?? "unreachable",
        () => {
          log.warn("api", "Theatron unreachable", {
            route,
            ms: Date.now() - started,
            error,
          });
        },
      );
      throw new TransportError("Theatron unreachable", { cause: error });
    });
    log.recovered("api:reachability", () => {
      log.info("api", "Theatron reachable again", { route });
    });
    if (response.status >= 500)
      log.warn("api", "Theatron server error", {
        route,
        status: response.status,
        ms: Date.now() - started,
      });
    if (
      response.status === 401 &&
      retry &&
      this.tokens &&
      !path.startsWith("/auth/")
    ) {
      await this.refresh(this.tokens.refreshToken);
      return this.request<T>(path, body, tenantId, { retry: false, method });
    }
    if ([502, 503, 504].includes(response.status))
      throw new TransportError("Theatron temporarily unavailable");
    if (!response.ok)
      throw new ApiError(
        response.status,
        response.status < 500
          ? engineMessage(await response.json().catch(() => undefined))
          : undefined,
      );
    return response.status === 204
      ? (undefined as T)
      : ((await response.json()) as T);
  };
}
