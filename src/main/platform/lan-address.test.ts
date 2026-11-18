import { describe, expect, test } from "bun:test";
import type { NetworkInterfaceInfo } from "node:os";
import { lanIPv4 } from "launcher/main/platform/lan-address.ts";

const ipv4 = (address: string, internal = false): NetworkInterfaceInfo => ({
  address,
  family: "IPv4",
  internal,
  netmask: "255.255.255.0",
  mac: "00:00:00:00:00:00",
  cidr: `${address}/24`,
});

const ipv6 = (address: string): NetworkInterfaceInfo => ({
  address,
  family: "IPv6",
  internal: false,
  netmask: "ffff:ffff:ffff:ffff::",
  mac: "00:00:00:00:00:00",
  cidr: `${address}/64`,
  scopeid: 0,
});

describe("lanIPv4", () => {
  test("answers each RFC 1918 range", () => {
    for (const address of [
      "10.0.0.4",
      "172.16.0.4",
      "172.31.255.4",
      "192.168.1.107",
    ])
      expect(lanIPv4({ en0: [ipv4(address)] })).toBe(address);
  });

  test("skips internal, IPv6, public, link-local, Tailscale's 100.64/10 and the edges of 172.16/12", () => {
    expect(
      lanIPv4({
        lo0: [ipv4("127.0.0.1", true), ipv4("10.0.0.9", true)],
        utun4: [ipv4("100.101.102.103"), ipv4("100.64.0.1")],
        en1: [ipv6("fd00::1"), ipv4("169.254.3.4"), ipv4("203.0.113.7")],
        en2: [ipv4("172.15.0.1"), ipv4("172.32.0.1"), ipv4("192.169.0.1")],
        en0: [ipv6("fe80::1"), ipv4("192.168.1.107")],
      }),
    ).toBe("192.168.1.107");
  });

  test("keeps the order the OS lists interfaces in, whatever their names", () => {
    const en0 = [ipv4("192.168.1.107")],
      bridge100 = [ipv4("192.168.64.1")];
    expect(lanIPv4({ en0, bridge100 })).toBe("192.168.1.107");
    expect(lanIPv4({ bridge100, en0 })).toBe("192.168.64.1");
  });

  test("is null without a private IPv4", () => {
    expect(lanIPv4({})).toBeNull();
    expect(
      lanIPv4({
        lo0: [ipv4("127.0.0.1", true)],
        utun4: [ipv4("100.101.102.103")],
        en0: undefined,
      }),
    ).toBeNull();
  });
});
