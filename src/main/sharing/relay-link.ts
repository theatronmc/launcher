import { connect, type TLSSocket } from "node:tls";
import {
  PUBLIC_ADDRESS_TOKEN_TTL_SECONDS,
  RELAY_ALPN,
  RELAY_DEAD_AFTER_MS,
  RELAY_MAX_FRAME_BYTES,
  RELAY_PING_INTERVAL_MS,
  RELAY_PROTOCOL_VERSION,
  type AgentMessage,
  type PublicAddressTokenResponse,
  type RelayCloseReason,
  type RelayMessage,
} from "launcher/shared/core/public-address.ts";
import type {
  SharingState,
  SharingStopReason,
} from "launcher/shared/local-servers.ts";
import { bridgeBedrock } from "launcher/main/sharing/bedrock-bridge.ts";
import type { FrontDoor } from "launcher/main/sharing/front-door.ts";
import { SharingRefused } from "launcher/main/platform/sharing-refused.ts";
import { errorCode, log } from "launcher/main/platform/logger.ts";

export interface RelayEndpoint {
  host: string;
  port: number;
  /** A development CA; packaged builds trust the system store only. */
  ca?: string;
}

export function encodeFrame(message: AgentMessage | RelayMessage): Buffer {
  const body = Buffer.from(JSON.stringify(message));
  const frame = Buffer.alloc(4 + body.length);
  frame.writeUInt32BE(body.length);
  body.copy(frame, 4);
  return frame;
}

/** Half of `exp - iat`: both come from the engine's clock, so a skewed host clock cannot shift it. */
export function renewalDelayMs(token: string): number {
  try {
    const { iat, exp } = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
    ) as { iat: number; exp: number };
    const half = ((exp - iat) * 1000) / 2;
    if (Number.isFinite(half) && half > 0) return half;
  } catch {
    /* Not a JWT: fall through to the contract's lifetime. */
  }
  return (PUBLIC_ADDRESS_TOKEN_TTL_SECONDS * 1000) / 2;
}

export class FrameReader {
  private buffer = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    const messages: unknown[] = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32BE(0);
      if (length > RELAY_MAX_FRAME_BYTES)
        throw new Error("Relay frame too large");
      if (this.buffer.length < 4 + length) break;
      messages.push(
        JSON.parse(this.buffer.subarray(4, 4 + length).toString("utf8")),
      );
      this.buffer = this.buffer.subarray(4 + length);
    }
    return messages;
  }
}

/** Relay refusals that retrying cannot fix: the user or an operator has to act. */
function terminal(
  reason: RelayCloseReason,
): reason is Extract<RelayCloseReason, SharingStopReason> {
  return (
    reason === "taken_over" ||
    reason === "address_in_use" ||
    reason === "bad_token"
  );
}

export interface RelayLinkOptions {
  endpoint: RelayEndpoint;
  token(): Promise<PublicAddressTokenResponse>;
  frontDoor(): FrontDoor | undefined;
  /** Geyser's local UDP port (the front door's number), while the server runs. */
  geyserPort(): number | undefined;
  retry?: { firstMs: number; maxMs: number };
}

let links = 0;

/**
 * One runtime's Online Sharing: a control connection to the relay, one agent-opened
 * connection per relayed player handed to the front door, and the token renewed at half its life.
 */
export class RelayLink {
  private current: SharingState = { kind: "off" };
  private session = 0;
  private failures = 0;
  /** The last token presented to the relay: its lifetime times the next renewal. */
  private presented = "";
  /** The Bedrock Relay Port the relay bound for this session, from its token. */
  private bedrockPort: number | undefined;
  private control: TLSSocket | null = null;
  private readonly players = new Set<TLSSocket>();
  private readonly timers = new Set<NodeJS.Timeout>();
  private readonly failureKey = `sharing:${String(++links)}`;

  constructor(private readonly options: RelayLinkOptions) {}

  get state(): SharingState {
    return this.current;
  }

  start() {
    if (["connecting", "active", "reconnecting"].includes(this.current.kind))
      return;
    this.failures = 0;
    this.open("connecting");
  }

  /** Switch off, logout or server stop: "off" means off, so relayed players go too. */
  stop(reason?: Extract<SharingStopReason, "signed_out" | "server_stopped">) {
    this.end(reason ? { kind: "stopped", reason } : { kind: "off" });
    for (const player of this.players) player.destroy();
    this.players.clear();
  }

  /** Ends the control session only: players already in stay until they leave. */
  private end(state: SharingState) {
    this.session++;
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.control?.destroy();
    this.control = null;
    this.become(state);
  }

  private become(state: SharingState) {
    if (state.kind !== this.current.kind)
      log.info("sharing", "State", {
        state: state.kind,
        reason: state.kind === "stopped" ? state.reason : undefined,
      });
    this.current = state;
  }

  private open(kind: "connecting" | "reconnecting") {
    this.end({ kind });
    const session = this.session;
    void this.options.token().then(
      (grant) => {
        if (session === this.session) this.dial(session, grant);
      },
      (error: unknown) => {
        if (session === this.session) this.refused(error);
      },
    );
  }

  private refused(error: unknown) {
    if (error instanceof SharingRefused)
      this.end({ kind: "stopped", reason: error.reason });
    else this.retry();
  }

  /** Exponential from `firstMs` to `maxMs` with jitter, never below `firstMs`. */
  private delay(attempt: number): number {
    const { firstMs, maxMs } = this.options.retry ?? {
      firstMs: 1000,
      maxMs: 60_000,
    };
    const ceiling = Math.min(maxMs, firstMs * 2 ** attempt);
    return Math.max(firstMs, ceiling * (0.5 + Math.random() / 2));
  }

  private retry() {
    const delay = this.delay(this.failures++);
    this.end({ kind: "reconnecting" });
    this.after(delay, () => {
      this.open("reconnecting");
    });
  }

  /** The relay closed the session: a route already given up on is not reconnected. */
  private lost() {
    if (this.current.kind === "stopped") this.end(this.current);
    else this.retry();
  }

  private dial(session: number, grant: PublicAddressTokenResponse) {
    const socket = this.connect();
    this.control = socket;
    const reader = new FrameReader();
    let lastHeard = Date.now();
    this.presented = grant.token;
    this.bedrockPort = grant.bedrockPort;
    socket.once("secureConnect", () => {
      this.send(socket, {
        kind: "hello",
        protocol: RELAY_PROTOCOL_VERSION,
        token: grant.token,
      });
    });
    this.every(RELAY_PING_INTERVAL_MS, () => {
      if (Date.now() - lastHeard > RELAY_DEAD_AFTER_MS) socket.destroy();
      else this.send(socket, { kind: "ping" });
    });
    socket.on("data", (chunk: Buffer) => {
      lastHeard = Date.now();
      try {
        for (const message of reader.push(chunk))
          this.receive(session, socket, message as RelayMessage);
      } catch (error) {
        log.warn("sharing", "Unreadable relay message", { error });
        socket.destroy();
      }
    });
    socket.on("error", (error) => {
      log.onChange(this.failureKey, errorCode(error) ?? "failed", () => {
        log.warn("sharing", "Relay connection failed", { error });
      });
    });
    socket.on("close", () => {
      if (session === this.session) this.lost();
    });
  }

  private receive(session: number, socket: TLSSocket, message: RelayMessage) {
    if (session !== this.session) return;
    switch (message.kind) {
      case "ready":
        this.failures = 0;
        log.recovered(this.failureKey, () => {
          log.info("sharing", "Relay reachable again");
        });
        this.become({
          kind: "active",
          address: message.address,
          ...(this.bedrockPort !== undefined
            ? { bedrockPort: this.bedrockPort }
            : {}),
        });
        this.renewAt(session, socket);
        return;
      case "renewed":
        this.renewAt(session, socket);
        return;
      case "incoming":
        this.admit(message);
        return;
      case "ping":
        this.send(socket, { kind: "pong" });
        return;
      case "closed":
        if (terminal(message.reason))
          this.end({ kind: "stopped", reason: message.reason });
        else this.lost();
    }
  }

  /**
   * An unreachable engine is retried until the relay reports `expired`. A refusal stops renewing
   * and says why, but the route stays until the relay expires it.
   */
  private renewAt(session: number, socket: TLSSocket) {
    let attempt = 0;
    const renew = (): void => {
      void this.options.token().then(
        (grant) => {
          if (session !== this.session) return;
          // Bedrock Support changed (in the Web Panel, say): the relay binds the port on `hello`
          // only, so a new session presents the new token. Players already in stay.
          if (grant.bedrockPort !== this.bedrockPort) {
            this.end({ kind: "reconnecting" });
            this.dial(this.session, grant);
            return;
          }
          this.presented = grant.token;
          this.send(socket, { kind: "renew", token: grant.token });
        },
        (error: unknown) => {
          if (session !== this.session) return;
          if (error instanceof SharingRefused)
            this.become({ kind: "stopped", reason: error.reason });
          else this.after(this.delay(attempt++), renew);
        },
      );
    };
    this.after(renewalDelayMs(this.presented), renew);
  }

  private admit(message: Extract<RelayMessage, { kind: "incoming" }>) {
    const door = this.options.frontDoor();
    // A Bedrock flow needs Geyser's port; a Java one goes to the door.
    const geyserPort =
      message.transport === "bedrock" ? this.options.geyserPort() : null;
    if (!door || geyserPort === undefined) return;
    const player = this.connect();
    this.players.add(player);
    player.once("secureConnect", () => {
      player.write(
        encodeFrame({ kind: "attach", connectionId: message.connectionId }),
      );
      if (geyserPort !== null) bridgeBedrock(player, geyserPort);
      else
        door.accept(player, {
          address: message.clientAddress,
          port: message.clientPort,
        });
    });
    player.on("error", () => player.destroy());
    player.on("close", () => this.players.delete(player));
  }

  private connect(): TLSSocket {
    const { host, port, ca } = this.options.endpoint;
    return connect({
      host,
      port,
      servername: host,
      ALPNProtocols: [RELAY_ALPN],
      minVersion: "TLSv1.3",
      ...(ca ? { ca } : {}),
    });
  }

  private send(socket: TLSSocket, message: AgentMessage) {
    if (socket.writable) socket.write(encodeFrame(message));
  }

  private after(ms: number, run: () => void) {
    const timer = setTimeout(() => {
      this.timers.delete(timer);
      run();
    }, ms);
    this.timers.add(timer);
  }

  private every(ms: number, run: () => void) {
    this.timers.add(setInterval(run, ms));
  }
}
