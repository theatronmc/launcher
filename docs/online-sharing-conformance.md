# Online Sharing conformance

`test/online-sharing.conformance.ts` checks that the engine, the relay and the launcher agree on Online Sharing, and that two Theatron instances never share tokens, domains or sessions. It runs:

- two core engines from a [theatron](https://github.com/theatronmc/theatron) checkout, A and B, each with its own Postgres database, RS256 signing key, issuer (`conformance-instance-a`, `conformance-instance-b`), Public Address domain (`play.a.sharing.test`, `play.b.sharing.test`), relay endpoint and Bedrock Relay Port;
- two [relay](https://github.com/theatronmc/relay) processes, each trusting only its own engine's public key and issuer;
- the launcher's own code: instance discovery reads each engine's `/.well-known/theatron-instance`, `RelayLink` and the front door carry the players, and `LocalServers` chooses the relay when the active instance changes.

Tokens come from each engine's `POST /api/tenants/servers/:id/public-address-token`. The renewal and expiry cases need tokens that live seconds, not ten minutes: they take a token from the endpoint and re-sign its claims with that engine's key and a shorter `exp`. Paper, Geyser and the players are fakes; the relay certificate is the development certificate in `test/fixtures/relay-tls`.

## What it covers

Per instance, through that instance's relay:

| Case         | Expectation                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| Java join    | a login through the Public Address reaches Paper with the player's address                                          |
| Bedrock join | a RakNet ping to the Bedrock Relay Port in the token reaches Geyser                                                 |
| renewal      | the agent asks the engine again at half the token's life; the address stays routed past the first token's expiry    |
| expiry       | with the engine unreachable, the relay expires the address: a piped player stays, a new one sees the server offline |
| takeover     | a second computer sharing the same server takes the address; the first stops with `taken_over`                      |
| reconnect    | after a relay restart the agent reconnects by itself and players join again                                         |
| rate limit   | over `connections_per_minute` from one IP, the relay answers the login itself                                       |
| shutdown     | on `SIGTERM` the agent reconnects, a piped player keeps working until the drain deadline, then the relay exits      |

Across instances:

| Case                     | Expectation                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| tokens                   | A's token presented to relay B, and B's to relay A, stop the agent with `bad_token`                                                        |
| domains                  | an address under B's domain sent to relay A is offline; relay B routes it                                                                  |
| one Paper, two instances | the same Paper shared through both relays has two addresses and two sessions; a takeover on A leaves B's session and its players untouched |
| switching                | with A active, sharing goes through relay A only; after switching to B, B's server goes through relay B only, and A's server is not found  |
| vectors                  | the engine, relay and launcher copies of `public-address-v1.json` have the pinned SHA-256                                                  |

## Running it

Requirements: Docker, a built relay, and a core checkout with its dependencies installed. Without one of them the suite is skipped.

```sh
# relay: build the binary
cargo build --locked                     # in the relay checkout

# core: a checkout at the pinned commit, dependencies installed, no apps/engine/.env
bun install --frozen-lockfile            # in the theatron checkout

# launcher
bun install
bun run test:conformance
```

`RELAY_BIN` (default `../relay/target/debug/theatron-relay`), `RELAY_DIR` (default `../relay`) and `THEATRON_CORE_DIR` (default `../theatron`) point at other locations. A core checkout that a branch merge has moved past its installed dependencies does not boot; export the pinned commit instead (`git archive <commit> | tar -x -C <dir>`, then `bun install --frozen-lockfile` there) and set `THEATRON_CORE_DIR`.

The suite starts one `postgres:16-alpine` container named `theatron-conformance-postgres-<run>`, labelled `com.theatronmc.conformance=online-sharing`, with a database per engine, and removes it by name at the end. Engines run in development mode with an in-memory instance trust root, on free loopback ports; their first operator is created through the setup link each engine logs at boot. A run takes about 30 seconds once the image is pulled.

## Pinned versions

The last run that passed, 22 of 22:

| Component                | Version                                                                    |
| ------------------------ | -------------------------------------------------------------------------- |
| relay                    | `086dff41d3260b4f677c9f489ec5e6f70723654b`                                 |
| core (engine)            | `ea7448af`                                                                 |
| launcher                 | the commit that adds this page                                             |
| `public-address-v1.json` | SHA-256 `42cb67d11d278a81fe337c7e8b7525d2f04eb326108db89223db91f8544f6c18` |
| relay protocol           | `hello.protocol` 1, ALPN `theatron-relay/1`                                |

Update this table, and `VECTORS_V1_SHA256` in the suite when the vectors change, whenever a run against newer commits passes.

## Upgrade and rollback order

The relay is the only component that both an engine and a launcher depend on, so it moves first on the way up and last on the way down, as the relay's `PROTOCOL.md` ("Versions and compatibility") sets out.

**A protocol or token version bump (v1 to v2):**

1. Upgrade every relay to a release that accepts v1 and v2. Run this suite with the new relay against the current engine and launcher: nothing else has changed, so it must still pass on v1.
2. Upgrade the engines (token contract) and release the launcher (agent protocol). An instance upgrades its engine; launchers update on their own schedule, so v1 and v2 agents meet the same relay during the overlap.
3. Only when no supported engine or launcher sends v1 any more, release a relay that drops v1.

**Rollback** runs in reverse: engines and launcher back to v1 first, the relay last. A relay is never rolled back below the newest version an engine or launcher still in use sends.

**A change within v1** (bug fix, limits, a new signing key): the components move independently. A new engine signing key is trusted by the relay first (add its file to `token.public_keys` and restart, or write it to a path already listed and send `SIGHUP`), then the engine switches to it, then the old key leaves the list.

Each instance upgrades its own relay against its own engine: two instances, hosted or self-hosted, share no relay, key or domain, so neither waits for the other.
