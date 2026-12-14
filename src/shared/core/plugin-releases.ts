import {
  isBoolean,
  isNullableNumber,
  isNullableString,
  isNumber,
  isRecord,
  isString,
} from "launcher/shared/core/guards.ts";

export const RELEASE_CHANNELS = ["release", "beta", "alpha"] as const;
export type ReleaseChannel = (typeof RELEASE_CHANNELS)[number];

export const CERTIFICATION_KINDS = [
  "verified",
  "local-unverified",
  "legacy-declared",
] as const;
export type CertificationKind = (typeof CERTIFICATION_KINDS)[number];

/**
 * One live plugin build with its public download, from `GET /api/tenants/plugin-releases`. The
 * list is flat and newest first.
 */
export interface PluginReleaseDownload {
  targetId: string;
  target: string;
  version: string;
  channel: ReleaseChannel;
  featured: boolean;
  minecraftVersion: string;
  requiredJavaVersion: number;
  /** The certified Paper build; `null` when the release cannot pin one. */
  paperBuild: number | null;
  paperServerSha256: string | null;
  jarUrl: string;
  jarSha256: string;
  jarSize: number;
  /** How the instance vouches for the build: only `verified` is certified. */
  certificationKind: CertificationKind;
}

export function isPluginReleaseDownload(
  value: unknown,
): value is PluginReleaseDownload {
  return (
    isRecord(value) &&
    isString(value.targetId) &&
    isString(value.target) &&
    isString(value.version) &&
    (RELEASE_CHANNELS as readonly unknown[]).includes(value.channel) &&
    isBoolean(value.featured) &&
    isString(value.minecraftVersion) &&
    isNumber(value.requiredJavaVersion) &&
    isNullableNumber(value.paperBuild) &&
    isNullableString(value.paperServerSha256) &&
    isString(value.jarUrl) &&
    isString(value.jarSha256) &&
    isNumber(value.jarSize) &&
    (CERTIFICATION_KINDS as readonly unknown[]).includes(
      value.certificationKind,
    )
  );
}
