/** `192.168.1.7:25565` as a Bedrock client asks for it: the host and the port apart. */
export function splitLocalAddress(
  address: string,
): { host: string; port: string } | null {
  const colon = address.lastIndexOf(":");
  if (colon <= 0 || colon === address.length - 1) return null;
  return { host: address.slice(0, colon), port: address.slice(colon + 1) };
}
