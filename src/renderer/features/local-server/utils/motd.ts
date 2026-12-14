import type { CSSProperties } from "react";

const COLORS: Record<string, string> = {
  "0": "#000000",
  "1": "#0000AA",
  "2": "#00AA00",
  "3": "#00AAAA",
  "4": "#AA0000",
  "5": "#AA00AA",
  "6": "#FFAA00",
  "7": "#AAAAAA",
  "8": "#555555",
  "9": "#5555FF",
  a: "#55FF55",
  b: "#55FFFF",
  c: "#FF5555",
  d: "#FF55FF",
  e: "#FFFF55",
  f: "#FFFFFF",
};

export interface MotdSegment {
  text: string;
  style: CSSProperties;
}

/** `§` formatting codes as styled runs. A colour resets the styles, as it does in the game. */
export function motdSegments(motd: string): MotdSegment[] {
  const base: CSSProperties = { color: COLORS["7"] };
  let style = base;
  const segments: MotdSegment[] = [];
  for (const [index, part] of motd.split(/§([0-9a-fk-or])/i).entries()) {
    if (index % 2 === 0) {
      if (part) segments.push({ text: part, style });
      continue;
    }
    const code = part.toLowerCase();
    const color = COLORS[code];
    if (color) style = { color };
    else if (code === "r") style = base;
    else if (code === "l") style = { ...style, fontWeight: 700 };
    else if (code === "o") style = { ...style, fontStyle: "italic" };
    else if (code === "n" || code === "m")
      style = {
        ...style,
        textDecoration: [
          style.textDecoration,
          code === "n" ? "underline" : "line-through",
        ]
          .filter(Boolean)
          .join(" "),
      };
  }
  return segments;
}
