import { isRecord } from "launcher/shared/core/guards.ts";

export const EXTENSION_RUNTIME_STATES = [
  "preparing",
  "restart_required",
  "blocked",
  "ready",
  "unobserved",
  "stale",
  "outdated",
] as const;

/**
 * What the engine wants installed on a server and what the plugin reports running, from
 * `GET /api/tenants/servers/:id/extensions/installation`. The launcher only waits for the two to
 * agree, so the desired side stays opaque.
 */
export interface ExtensionInstallationView {
  desired: Record<string, unknown> | null;
  runtime: { state: (typeof EXTENSION_RUNTIME_STATES)[number] };
}

export function isExtensionInstallationView(
  value: unknown,
): value is ExtensionInstallationView {
  if (!isRecord(value) || !isRecord(value.runtime)) return false;
  return (
    (value.desired === null || isRecord(value.desired)) &&
    (EXTENSION_RUNTIME_STATES as readonly unknown[]).includes(
      value.runtime.state,
    )
  );
}
