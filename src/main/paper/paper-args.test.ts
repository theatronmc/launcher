import { describe, expect, test } from "bun:test";
import { paperJavaArgs, validPort } from "launcher/main/paper/paper-args.ts";

describe("paperJavaArgs", () => {
  test("puts Bedrock on the port the launcher shows, on every interface, beside the heap and the jar", () => {
    expect(paperJavaArgs(2048, 64413)).toEqual([
      "-Xms512M",
      "-Xmx2048M",
      "-DgeyserUdpPort=64413",
      "-DgeyserUdpAddress=0.0.0.0",
      "-jar",
      "paper.jar",
      "nogui",
    ]);
  });

  test("accepts only a real port", () => {
    expect(validPort(64413)).toBe(true);
    for (const port of [0, 65536, 1.5, "64413", undefined, null])
      expect(validPort(port)).toBe(false);
  });
});
