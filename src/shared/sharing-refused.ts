import type { SharingStopReason } from "launcher/shared/local-servers.ts";

/** The engine refused a Public Address token: retrying cannot help until the user acts. */
export class SharingRefused extends Error {
  constructor(
    readonly reason: Extract<
      SharingStopReason,
      "signed_out" | "not_allowed" | "other_instance"
    >,
  ) {
    super(reason);
  }
}
