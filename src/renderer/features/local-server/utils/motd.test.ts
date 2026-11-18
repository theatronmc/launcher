import { describe, expect, test } from "bun:test";
import { motdSegments } from "launcher/renderer/features/local-server/utils/motd.ts";

describe("motdSegments", () => {
  test("draws plain text in the server list's gray", () => {
    expect(motdSegments("A Minecraft Server")).toEqual([
      { text: "A Minecraft Server", style: { color: "#AAAAAA" } },
    ]);
  });

  test("a colour code starts a new run", () => {
    expect(motdSegments("§aGreen §cRed")).toEqual([
      { text: "Green ", style: { color: "#55FF55" } },
      { text: "Red", style: { color: "#FF5555" } },
    ]);
  });

  test("a colour resets the styles before it, and reset returns to gray", () => {
    const segments = motdSegments("§lBold§bCyan§rPlain");
    expect(segments.map((segment) => segment.style)).toEqual([
      { color: "#AAAAAA", fontWeight: 700 },
      { color: "#55FFFF" },
      { color: "#AAAAAA" },
    ]);
  });

  test("underline and strikethrough combine", () => {
    expect(motdSegments("§n§mBoth")[0]?.style.textDecoration).toBe(
      "underline line-through",
    );
  });
});
