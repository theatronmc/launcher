import { describe, expect, test } from "bun:test";
import { splitLocalAddress } from "launcher/renderer/features/local-server/utils/local-address.ts";

describe("the local address for a Bedrock client", () => {
  test("splits the host from the port", () => {
    expect(splitLocalAddress("192.168.1.107:60759")).toEqual({
      host: "192.168.1.107",
      port: "60759",
    });
  });

  test("gives nothing to split without both halves", () => {
    expect(splitLocalAddress("192.168.1.107")).toBeNull();
    expect(splitLocalAddress("192.168.1.107:")).toBeNull();
    expect(splitLocalAddress(":60759")).toBeNull();
  });
});
