import type { NetworkInterfaceInfo } from "node:os";

/**
 * The IPv4 other computers on the LAN reach this one at: the first private (RFC 1918)
 * external address, in the order the OS lists its interfaces. That order is stable and puts the
 * primary adapters first; sorting by name would put macOS's `bridge100` (VMs, Internet Sharing)
 * before `en0`. A VPN's CGNAT address (Tailscale's 100.64/10) is not RFC 1918, so it never wins.
 */
export function lanIPv4(
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
): string | null {
  for (const entries of Object.values(interfaces))
    for (const { family, internal, address } of entries ?? [])
      if (family === "IPv4" && !internal && privateIPv4(address))
        return address;
  return null;
}

function privateIPv4(address: string): boolean {
  const [a, b] = address.split(".").map(Number) as [number, number];
  return (
    a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
  );
}
