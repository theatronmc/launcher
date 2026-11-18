import { t } from "launcher/main/platform/language.ts";

/** Why an instance was refused, with what a message needs to say it plainly. */
export type DiscoveryProblem =
  | { code: "invalid-address" }
  | { code: "credentials-in-address" }
  | { code: "unsupported-scheme" }
  | { code: "insecure-origin"; origin: string }
  | { code: "redirected"; origin: string; location: string | null }
  | { code: "tls"; origin: string }
  | { code: "unreachable"; origin: string }
  | { code: "timeout"; origin: string }
  | { code: "not-theatron"; origin: string }
  | { code: "http-error"; origin: string; status: number }
  | { code: "invalid-document"; origin: string }
  | { code: "unsupported-schema"; origin: string }
  | { code: "origin-mismatch"; entered: string; declared: string }
  | { code: "identity-mismatch"; origin: string }
  | { code: "launcher-too-old"; minimum: number }
  | { code: "instance-too-old"; origin: string }
  | { code: "no-plugin-target"; origin: string }
  | { code: "missing-plugin-target"; minecraftVersion: string }
  | {
      code: "plugin-version-not-offered";
      minecraftVersion: string;
      pluginVersion: string;
    }
  | {
      code: "unverified-plugin-release";
      minecraftVersion: string;
      pluginVersion: string;
    }
  | { code: "invalid-link-code" }
  | { code: "foreign-link-code"; origin: string }
  | { code: "untrusted-instance"; origin: string };

/** A success carrying `T`, or the problem that refused it. */
export type DiscoveryOutcome<T extends object = object> =
  ({ ok: true } & T) | { ok: false; problem: DiscoveryProblem };

/** The refusal worded in the launcher's language. */
export function discoveryProblemMessage(problem: DiscoveryProblem): string {
  switch (problem.code) {
    case "invalid-address":
      return t("Instance.problem.invalidAddress");
    case "credentials-in-address":
      return t("Instance.problem.credentialsInAddress");
    case "unsupported-scheme":
      return t("Instance.problem.unsupportedScheme");
    case "insecure-origin":
      return t("Instance.problem.insecureOrigin", { origin: problem.origin });
    case "redirected":
      return problem.location === null
        ? t("Instance.problem.redirectedElsewhere", { origin: problem.origin })
        : t("Instance.problem.redirected", {
            origin: problem.origin,
            location: problem.location,
          });
    case "tls":
      return t("Instance.problem.tls", { origin: problem.origin });
    case "unreachable":
      return t("Instance.problem.unreachable", { origin: problem.origin });
    case "timeout":
      return t("Instance.problem.timeout", { origin: problem.origin });
    case "not-theatron":
      return t("Instance.problem.notTheatron", { origin: problem.origin });
    case "http-error":
      return t("Instance.problem.httpError", {
        origin: problem.origin,
        status: problem.status,
      });
    case "invalid-document":
      return t("Instance.problem.invalidDocument", { origin: problem.origin });
    case "unsupported-schema":
      return t("Instance.problem.unsupportedSchema", {
        origin: problem.origin,
      });
    case "origin-mismatch":
      return t("Instance.problem.originMismatch", {
        entered: problem.entered,
        declared: problem.declared,
      });
    case "identity-mismatch":
      return t("Instance.problem.identityMismatch", { origin: problem.origin });
    case "launcher-too-old":
      return t("Instance.problem.launcherTooOld");
    case "instance-too-old":
      return t("Instance.problem.instanceTooOld", { origin: problem.origin });
    case "no-plugin-target":
      return t("Instance.problem.noPluginTarget", { origin: problem.origin });
    case "missing-plugin-target":
      return t("Instance.problem.missingPluginTarget", {
        minecraftVersion: problem.minecraftVersion,
      });
    case "plugin-version-not-offered":
      return t("Instance.problem.pluginVersionNotOffered", {
        minecraftVersion: problem.minecraftVersion,
        pluginVersion: problem.pluginVersion,
      });
    case "unverified-plugin-release":
      return t("Instance.problem.unverifiedPluginRelease", {
        minecraftVersion: problem.minecraftVersion,
        pluginVersion: problem.pluginVersion,
      });
    case "invalid-link-code":
      return t("Instance.problem.invalidLinkCode");
    case "foreign-link-code":
      return t("Instance.problem.foreignLinkCode", { origin: problem.origin });
    case "untrusted-instance":
      return t("Instance.problem.untrustedInstance", {
        origin: problem.origin,
      });
  }
}
