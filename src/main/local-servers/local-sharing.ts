import type { RuntimeCloud } from "launcher/main/instance/runtime-cloud.ts";
import { log } from "launcher/main/platform/logger.ts";
import {
  RelayLink,
  type RelayEndpoint,
} from "launcher/main/sharing/relay-link.ts";
import type { LocalRuntime } from "launcher/main/local-servers/local-runtime.ts";

/** The server's Public Address link; it reads the runtime's front door as it opens and closes. */
export function createSharing(
  runtime: LocalRuntime,
  endpoint: RelayEndpoint,
  cloud: RuntimeCloud,
): RelayLink {
  const { journal } = runtime;
  return new RelayLink({
    endpoint,
    token: () =>
      cloud.publicAddressToken(journal.tenantId, journal.serverId ?? ""),
    frontDoor: () => runtime.frontDoor,
    geyserPort: () => (runtime.frontDoor ? journal.minecraftPort : undefined),
  });
}

/** Applies the switch; the caller has already saved it in the journal. */
export function applySharingSwitch(
  runtime: LocalRuntime,
  sharing: RelayLink,
  enabled: boolean,
) {
  log.info("sharing", "Switch", { runtime: runtime.journal.id, enabled });
  if (!enabled) sharing.stop();
  else if (runtime.frontDoor) sharing.start();
}

/** Logout ends every Public Address; signing in again resumes the servers whose switch is on. */
export function applyAccountChange(runtime: LocalRuntime, signedIn: boolean) {
  if (!runtime.journal.onlineSharing || !runtime.frontDoor) return;
  if (signedIn) runtime.sharing?.start();
  else runtime.sharing?.stop("signed_out");
}

export function endSharing(runtime: LocalRuntime) {
  if (runtime.journal.onlineSharing) runtime.sharing?.stop("server_stopped");
}
