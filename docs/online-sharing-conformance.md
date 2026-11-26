# Online Sharing conformance

`test/online-sharing.conformance.ts` checks that the engine, the relay and the launcher agree on Online Sharing, and that two Theatron instances never share tokens, keys or sessions. It runs:

- two core engines from a [theatron](https://github.com/theatronmc/theatron) checkout, A and B, each with its own Postgres database, RS256 signing key, issuer (`conformance-instance-a`, `conformance-instance-b`), Public Address domain (`play.a.sharing.test`, `play.b.sharing.test`), relay endpoint and Bedrock Relay Port;
- two [relay](https://github.com/theatronmc/relay)s, each trusting only its own engine's public key and issuer: the binary, or the container image the relay's `Dockerfile` builds;
- the launcher's own code, as described below. Paper, Geyser and the players are fakes; the relay certificate is the development certificate in `test/fixtures/relay-tls`.

## What is the launcher's real path, and what is test wiring

| Part                                   | In the suite                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| instance discovery                     | real: each instance's relay endpoint comes from its engine's `/.well-known/theatron-instance` through the launcher's discovery                                                                                                                                                                                                                                                        |
| relay link, front door, Bedrock bridge | real: `RelayLink` and the front door carry every player                                                                                                                                                                                                                                                                                                                               |
| switching instances                    | real: `InstanceProfiles` saves both discovered instances, `LauncherHost` builds one `LauncherClient` per profile, each signed in through the browser flow against its engine (`test/fixtures/web-sign-in.ts` plays the browser), and `LocalServers` takes its tokens from `LauncherHost.runtimeCloud()`; sharing is switched with the `setOnlineSharing` and `selectProfile` commands |
| token source, per-instance cases       | test wiring: the token callback calls the engine's `POST /api/tenants/servers/:id/public-address-token` directly, as the workspace owner                                                                                                                                                                                                                                              |
| renewal and expiry                     | test wiring: tokens live ten minutes, so these take a token from the endpoint and re-sign its claims with that engine's key and a shorter `exp`                                                                                                                                                                                                                                       |
| a running Paper                        | test wiring: `test/fixtures/local-front-door.ts` gives a stopped local server the front door a running Paper would have opened, because `LocalServers` opens one only when it starts Java and Paper                                                                                                                                                                                   |

A live share cannot be torn down by switching instances: sharing needs a running Paper, and `LocalServers.bindInstances` refuses to switch while a server runs (`Main.errors.stopServersToSwitch`). The harness has no Paper process, so switching is allowed there; the suite turns sharing off first, as a user would have to.

## What it covers

Per instance, through that instance's relay:

| Case         | Expectation                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------- |
| Java join    | a login through the Public Address reaches Paper with the player's address                                          |
| Bedrock join | a RakNet unconnected ping to the Bedrock Relay Port in the token reaches Geyser                                     |
| renewal      | the agent asks the engine again at half the token's life; the address stays routed past the first token's expiry    |
| expiry       | with the engine unreachable, the relay expires the address: a piped player stays, a new one sees the server offline |
| takeover     | a second computer sharing the same server takes the address; the first stops with `taken_over`                      |
| reconnect    | after a relay restart the agent reconnects by itself and players join again                                         |
| rate limit   | over `connections_per_minute` from one IP, the relay answers the login itself                                       |
| shutdown     | on `SIGTERM` the agent reconnects, a piped player keeps working until the drain deadline, then the relay exits      |

Across instances:

| Case                     | Expectation                                                                                                                                                                                                     |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| keys, issuers, domains   | each engine signs with its own key and issuer, and its addresses are under its own domain                                                                                                                       |
| tokens                   | A's token presented to relay B, and B's to relay A, stop the agent with `bad_token`                                                                                                                             |
| key and issuer apart     | a relay refuses a token with its own issuer signed by the other engine's key, and one signed with its own engine's key but naming the other issuer; the same re-signing with its own key and issuer is accepted |
| no shared routing table  | an address routed by relay B is offline at relay A                                                                                                                                                              |
| one Paper, two instances | the same Paper shared through both relays has two addresses and two sessions; a takeover on A leaves B's session and its players untouched                                                                      |
| switching                | with A active, sharing goes through relay A only; after switching to B, B's server goes through relay B only, and A's server is not found                                                                       |
| vectors                  | the engine, relay and launcher copies of `public-address-v1.json` have the pinned SHA-256                                                                                                                       |

Known gaps, covered by the relay's own test suite rather than here: Bedrock is checked with an unconnected ping only (no Bedrock renewal, takeover, drain or cross-instance case), and the only limit exercised is the per-IP connection rate.

## Running it

Requirements: Docker, the relay (a binary or an image), and a core checkout with its dependencies installed. Without one of them the suite fails and names what is missing; it is never skipped.

```sh
# relay, in its checkout: the binary, the image, or both
cargo build --locked
docker build -t theatron-relay:conformance --build-arg VCS_REF="$(git rev-parse HEAD)" .

# core: a checkout at the pinned commit, dependencies installed, no apps/engine/.env
bun install --frozen-lockfile

# launcher
bun install
bun run test:conformance                                       # the binary
RELAY_IMAGE=theatron-relay:conformance bun run test:conformance  # the image
```

`RELAY_BIN` (default `../relay/target/debug/theatron-relay`), `RELAY_DIR` (default `../relay`, for the vectors and the binary's commit) and `THEATRON_CORE_DIR` (default `../theatron`) point at other locations. A core checkout that has moved past its installed dependencies does not boot; export the pinned commit instead (`git archive <commit> | tar -x -C <dir>`, then `bun install --frozen-lockfile` there) and set `THEATRON_CORE_DIR`.

The run prints which relay ran: the binary's path and its checkout's commit, or the image ID and the commit in its `org.opencontainers.image.revision` label. In image mode each relay is a container with its ports published on `127.0.0.1` under the same numbers, Bedrock as UDP; players connect over IPv4, and Paper sees the address Docker's port forwarding connects from rather than the player's.

The suite starts one `postgres:16-alpine` container named `theatron-conformance-postgres-<run>`, and in image mode one `theatron-conformance-relay-<id>` container per relay, all labelled `com.theatronmc.conformance=online-sharing`. Engines run in development mode with an in-memory instance trust root, on free loopback ports; their first operator is created through the setup link each engine logs at boot. Everything the run creates (containers by name, engine and relay processes by PID, temporary directories holding the engines' keys) is removed in `afterAll`, when an engine or relay fails to start, and on `SIGINT` or `SIGTERM`; Bun's test runner does not run exit handlers, so nothing depends on one. After a `SIGKILL` or a crashed test process, remove what is left by the run's id. The run prints it at the start (`Run: <run>`); every container carries the label `com.theatronmc.conformance.run=<run>`:

```sh
docker rm -f -v $(docker ps -aq --filter label=com.theatronmc.conformance.run=<run>)
```

Filtering on `com.theatronmc.conformance=online-sharing` alone also matches other runs' live containers. A run takes about 35 seconds with the binary and 45 to 75 with the image, once images are pulled.

The suite runs locally only: no relay image is published yet, and CI has no image to pull. It joins CI once relay images are published.

## Pinned versions

The last runs that passed, 23 of 23 in each mode:

| Component                | Version                                                                                                                                  |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| relay                    | `36b34fb84be011a296216821f8b845947b5d2e41` (binary, and image `sha256:6caf0c101d797b70925c76bef993e64012e876b14d63253d29cb0ae5d383e297`) |
| core (engine)            | `ea7448afc56513fd5ed9f2ee3b88625d44e9763d`                                                                                               |
| launcher                 | `444e901a8d9681e193f48704c143a987f2ff56a3` (the suite as tested)                                                                         |
| `public-address-v1.json` | SHA-256 `42cb67d11d278a81fe337c7e8b7525d2f04eb326108db89223db91f8544f6c18`                                                               |
| relay protocol           | `hello.protocol` 1, ALPN `theatron-relay/1`                                                                                              |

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
