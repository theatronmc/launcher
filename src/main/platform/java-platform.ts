import { AuthoredError } from "launcher/main/platform/authored-error.ts";

/** Shared host support and Adoptium mapping for admission, resolution and extraction. */
export function javaPlatform(
  platform: string = process.platform,
  architecture: string = process.arch,
) {
  if (
    platform === "darwin" &&
    (architecture === "arm64" || architecture === "x64")
  ) {
    return {
      platform,
      architecture,
      archive: "tar.gz",
      adoptium: {
        os: "mac",
        arch: architecture === "arm64" ? "aarch64" : "x64",
      },
    } as const;
  }
  if (platform === "win32" && architecture === "x64") {
    return {
      platform,
      architecture,
      archive: "zip",
      adoptium: { os: "windows", arch: "x64" },
    } as const;
  }
  throw new AuthoredError("Main.platform.unsupported");
}
