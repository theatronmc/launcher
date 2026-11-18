/**
 * The Java command line of a local Paper server, shared by the packaged worker that runs it and the
 * repository's local plugin installer that restarts it.
 *
 * `geyserUdpPort` puts Bedrock players on the port the launcher shows (the front door's), over UDP
 * beside the door's TCP: Paper's own port is internal and changes on a collision. Geyser reads the
 * property on every start; the `bedrock` module keeps `clone-remote-port` off so it counts.
 * `geyserUdpAddress` puts that listener on every interface like the door: Bedrock reaches a
 * Launcher-managed Server from the LAN, and from outside it through Online Sharing, whose bridge
 * still talks to Geyser on loopback.
 * Without Bedrock Support there is no Geyser and the properties are inert.
 */
export function paperJavaArgs(ramMb: number, bedrockPort: number): string[] {
  return [
    "-Xms512M",
    `-Xmx${String(ramMb)}M`,
    `-DgeyserUdpPort=${String(bedrockPort)}`,
    "-DgeyserUdpAddress=0.0.0.0",
    "-jar",
    "paper.jar",
    "nogui",
  ];
}

export function validPort(port: unknown): port is number {
  return (
    typeof port === "number" &&
    Number.isInteger(port) &&
    port >= 1 &&
    port <= 65535
  );
}
