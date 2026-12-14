import { describe, expect, test } from "bun:test";
import { formatFileSize } from "launcher/renderer/features/local-server/utils/file-format.ts";

describe("formatFileSize", () => {
  test("picks the unit by magnitude", () => {
    expect(formatFileSize(512, "en-US")).toBe("512 B");
    expect(formatFileSize(1536, "en-US")).toBe("1.5 KB");
    expect(formatFileSize(5 * 1024 * 1024, "en-US")).toBe("5 MB");
  });

  test("uses the locale's decimal separator", () => {
    expect(formatFileSize(1536, "it-IT")).toBe("1,5 KB");
  });

  test("shows a dash for a directory", () => {
    expect(formatFileSize(null, "en-US")).toBe("—");
  });
});
