import { describe, expect, test } from "bun:test";
import { createLauncherTranslator } from "launcher/shared/i18n/translator.ts";
import { relativeTime } from "launcher/renderer/features/fleet/utils/link-status.ts";

const t = createLauncherTranslator("en");
const now = Date.parse("2026-01-10T12:00:00Z");
const ago = (seconds: number) => new Date(now - seconds * 1000).toISOString();

describe("relativeTime", () => {
  test("reads a duration in the largest sensible unit", () => {
    expect(relativeTime(ago(20), t, now)).toBe("just now");
    expect(relativeTime(ago(5 * 60), t, now)).toBe("5 min ago");
    expect(relativeTime(ago(3 * 3600), t, now)).toBe("3 h ago");
    expect(relativeTime(ago(2 * 86_400), t, now)).toBe("2 d ago");
  });

  test("has nothing to say without a usable time", () => {
    expect(relativeTime(null, t, now)).toBeNull();
    expect(relativeTime("not a date", t, now)).toBeNull();
  });
});
