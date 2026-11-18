# Theatron Launcher

Theatron Launcher is a desktop application for creating and managing local Minecraft servers, then connecting them to a Theatron panel. It uses Electron and runs alongside the local Paper server.

> **Availability:** The launcher builds and runs from a checkout (`bun install`, `bun run dev`). There are no published installers yet, and installers built from source are neither signed nor notarized. App-store distribution is not available.

## What the launcher does

- Download compatible Java, Paper, and Theatron plugin artifacts.
- Create and supervise local servers, with console and local file access.
- Connect to a Theatron instance by its panel address, sign in to it through the system browser, and link each local server to it. Several instances can be saved; the launcher works with one at a time.
- Turn on Online Sharing and Bedrock support for a server when the instance offers them.

The launcher talks to that [Theatron engine and panel](https://github.com/theatronmc/theatron) for sign-in, server enrollment, and visual authoring. Its local server files and processes stay on the user's computer. Online Sharing uses the optional [Theatron Relay](https://github.com/theatronmc/relay).

### Supported platforms

| Platform    | Build                                    | Requires                    |
| ----------- | ---------------------------------------- | --------------------------- |
| macOS       | universal DMG, unsigned (`package:mac`)  | macOS 13 (Ventura) or later |
| Windows x64 | NSIS installer, unsigned (`package:win`) | Windows 10 or later         |

The minimums are Electron 44's own. There is no Linux build.

For the product, visit [theatronmc.com](https://theatronmc.com).

## Development

Requirements: [Bun](https://bun.sh) 1.3.11 (the version in `packageManager`). Electron is installed as a dependency.

```sh
bun install
bun run dev          # build, start Electron, rebuild and restart on changes
bun run gate         # format:check, typecheck, lint, test, build; stops at the first failure
bun run test         # unit tests next to the code, plus test/*.test.ts
bun run test:integration   # slow, opt-in tests against real Java, Paper and relay processes
```

The launcher has no instance compiled in. The API origin, the panel origin and the Online Sharing relay all come from the instance's discovery document (`/.well-known/theatron-instance`), read when an instance is added and again each time it becomes active. The build only names the address offered on first run:

| Variable                     | Development build       | `--release` build |
| ---------------------------- | ----------------------- | ----------------- |
| `LAUNCHER_DEFAULT_INSTANCE`  | `http://localhost:5173` | none              |
| `LAUNCHER_LEGACY_API_ORIGIN` | `http://localhost:3000` | none              |

`LAUNCHER_DEFAULT_INSTANCE` is a panel address, written into `dist/main/config.json` as `defaultInstance`. Without one, the first run asks for an address. `LAUNCHER_LEGACY_API_ORIGIN` is the API origin that earlier launchers, built for one instance, were compiled with; it is kept in `config.json` as `legacyApiOrigin`, so their saved session and their local servers can move to the right instance (see below). Addresses must be HTTPS, or HTTP on loopback.

An unpackaged launcher also reads `LAUNCHER_DEFAULT_INSTANCE` when it starts, and `LAUNCHER_RELAY_CA`, a PEM file trusted for the relay's certificate. Packaged builds ignore both.

`bun run package:mac` and `bun run package:win` run a `--release` build and write the unsigned installers into `release/`.

### Instances and saved sessions

`profiles.json` in the launcher's data directory lists the saved instances and the active one:

```json
{
  "version": 1,
  "profiles": [
    {
      "id": "<local random UUID>",
      "instanceId": "<the instance's UUID>",
      "panelOrigin": "https://theatron.example.org",
      "apiOrigin": "https://theatron.example.org",
      "discovery": {
        "schemaVersion": "instance-discovery.v1",
        "...": "the last document that passed every check"
      },
      "addedAt": "2026-11-18T10:00:00.000Z",
      "lastDiscoveredAt": "2026-11-18T10:00:00.000Z"
    }
  ],
  "activeProfileId": "<id>",
  "legacySession": "moved"
}
```

Each profile keeps its sign-in in its own `profiles/<id>/session.enc`, encrypted by the operating system: the API origin that issued it, the refresh token, the last verified account and workspaces, and the selected workspace. A session is only ever sent to the API origin that issued it. One found bound to another origin is not used: it is renamed to `session.enc.stale-<time>` and the profile asks to sign in again. A `profiles.json` that cannot be read is renamed to `profiles.json.corrupt-<time>` and the launcher says so; it is never overwritten.

An instance is saved once. Adding it again at the same panel and API addresses selects its profile. Adding it at a different address is refused with the address it is saved under, because its sign-in belongs to that address.

**Checking an instance.** When a profile becomes active, and at every start, its panel address is discovered again. What the check finds sets the profile's status:

| Status  | When                                                                                          | The account                                        |
| ------- | --------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| ready   | the same instance, at the same panel and API addresses; the saved document is updated         | signed in as before                                |
| offline | the instance cannot be reached, or answers with a server error; looked for again every 30 s   | the last verified account and workspaces are shown |
| blocked | a different instance answers at the panel address                                             | nothing is sent to it; the profile has no client   |
| problem | any other refusal, including the same instance now declaring a different panel or API address | nothing is sent to it; the profile has no client   |

A profile is never moved to another address on its own. **When an instance changes address**, its profile becomes a problem: remove it, add the instance at its new address, and sign in again. Local servers created on it keep its old API address, so the profile cannot be removed while they exist; move them as [described below](#local-servers-and-their-instance).

**Local servers and the instance's status.** Each local server belongs to the instance that admitted it (see [Local servers and their instance](#local-servers-and-their-instance)) and is listed only under that instance's profile. What a server can do depends on whether an account answers for its instance:

| Active profile               | Listed                                            | Stop, console, settings, files, open folder | Start, Restart, create, link, Online Sharing, Bedrock, web panel |
| ---------------------------- | ------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------- |
| ready, signed in             | servers of the workspaces the account administers | yes                                         | yes                                                              |
| offline, signed in           | the same, from the last verified account          | yes                                         | Start and Restart yes; create, link and sharing wait             |
| ready or offline, signed out | every server of the instance                      | yes                                         | no: sign in                                                      |
| blocked or problem           | every server of the instance                      | yes                                         | no: nothing is sent to the instance                              |

Restart stops the server in every case; starting it again needs the account. A server that is running, being prepared or stopping is always listed and stoppable, even if the signed-in account no longer administers its workspace, and Stop, console and files are never held up by a pending browser sign-in or an instance switch. The sign-in and instance screens show how many servers are on this computer and open them in a local-only view. Quitting the launcher stops every server.

**Switching instance** ends a pending browser sign-in and cancels the requests in flight before the next instance's client is built. It is refused while a server of the active instance is running, being prepared or stopping; Stop always works, so stop them first. The check and the switch are one step, made after the previous client is closed, so a start cannot slip in between: it is either refused or makes the switch fail, and the instance left stays connected. Nothing of a server moves with the switch: another instance's servers are not listed (the launcher shows how many there are), and their tenant and server ids, enrollment, plugin engine address and relay stay with their own instance.

**Signing out and removing an instance.** Signing out ends the session on the instance and deletes it here; the instance stays saved, and its servers stay listed for local control. Removing an instance is refused while local servers belong to it: the message names them. Their files stay where they are; to remove the instance, stop them and delete their folders first (open a server's folder from its Filesystem page), or keep the instance. Removing an instance first checks it again: if it still serves that profile at its saved addresses, the launcher asks its API to end the session, waiting at most 3 seconds and ignoring any failure. Then the profile's directory is deleted, which signs out on this computer either way. A blocked, offline or otherwise refused instance is removed here only, and its session ends when it expires on the instance.

**Upgrading an earlier launcher.** Earlier launchers kept one `session.enc` at the top of the data directory, for the instance they were built for. At the first start of this version, if the build has a default instance and its discovery document declares the same API origin as `legacyApiOrigin`, the session is moved into that instance's profile, bound to that API origin, and the profile becomes active; the earlier file is removed once the profile's copy is written. If there is no default instance, the API origins differ, the instance is already saved at other addresses, that profile already has a session, or the file cannot be read, the file stays where it is and the user signs in again; the launcher logs which case applied and does not look again. If the instance cannot be reached, nothing changes and the move is tried at the next start. A file left in place is never deleted.

Going back to an earlier version after the move finds no `session.enc` at the top of the data directory, so it asks to sign in again. The moved session stays in the profile for when the newer version runs again.

### Local servers and their instance

Each server lives in `local-servers/<id>/` in the data directory, and its record is `launcher.json` there. Version 2 of that record names the instance that admitted the server, from that instance's saved discovery document, beside its workspace (`tenantId`) and server id:

```json
{
  "v": 2,
  "id": "<creation request UUID, also the folder name>",
  "instance": {
    "instanceId": "<the instance's UUID>",
    "apiOrigin": "https://api.theatron.example.org",
    "panelOrigin": "https://theatron.example.org",
    "rootFingerprint": "<64 hex characters, or null>"
  },
  "bound": "admitted",
  "tenantId": "<workspace UUID>",
  "serverId": "<server UUID, null until admitted>",
  "name": "Survival",
  "...": "RAM, plugin target, ports, phase, Online Sharing switch as before"
}
```

`bound` is `admitted` for a server created by this launcher, `migrated` for one an earlier launcher created. A server is matched to a saved profile by instance id and API origin. Its plugin's `engine-url` is written from its own `apiOrigin`, a link code is sent to the plugin only if it pins that instance's trust root and names that API origin (otherwise the launcher refuses and nothing reaches the plugin, and an instance that publishes no root links no server). A server whose journal recorded a trust root is not linked at all if its instance now publishes another one, and Online Sharing uses that instance's relay. A record that fails validation is left as it is and reported, as before.

**Servers from an earlier launcher.** Earlier launchers wrote version 1 records, with no instance, and every server they created was admitted by the API origin they were built for, `legacyApiOrigin`. Nothing is moved and no server is relinked:

| Saved instances                                              | What happens to a version 1 server                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| exactly one whose discovered API origin is `legacyApiOrigin` | bound to it, `bound: "migrated"`: `launcher.json` is first copied to `launcher.json.v1-backup-<time>`, then rewritten as version 2. No other file in the folder changes: the world, `plugins/Theatron/config.yml` with its engine address, the plugin's enrollment and identity stay as they were. |
| none at that origin (or more than one)                       | stays version 1, in **Servers from an earlier launcher**, listed under every profile with Stop, console, settings, files and open folder only (no Restart, which would stop it and then fail). It is bound when that instance is added.                                                            |
| `legacyApiOrigin` is null                                    | stays in that group. The build named no earlier API origin, so the launcher cannot tell which instance admitted it.                                                                                                                                                                                |

When servers are bound this way the launcher shows a one-time, dismissible notice naming how many now appear under which instance. The check runs at every start and whenever an instance is saved. A self-built release without `legacyApiOrigin` can be given one: build it with `LAUNCHER_LEGACY_API_ORIGIN` set to the API origin the earlier build used, or set `legacyApiOrigin` in its `dist/main/config.json`, then add that instance. A build that drops `legacyApiOrigin` leaves servers not yet bound in the earlier group.

The backup is written once per server, never replaced and never deleted. **Rolling back** to an earlier launcher: it reads version 1 records only, so it reports version 2 servers as unreadable and keeps their files. Quit the launcher, and in each server folder copy `launcher.json.v1-backup-<time>` over `launcher.json`. Servers created after the upgrade have no backup; the earlier version does not list them, but their folders stay, and the newer version lists them again.

**Moving a server to another instance** is not automated. Its records, enrollment and links belong to the instance that admitted it, so moving means a new server there:

1. Stop the server and copy its folder somewhere safe.
2. Switch to the other instance and create a new server with the same Minecraft version.
3. Stop the new server, and copy the world folders (and any plugin data you want to keep) from the copy into the new server's folder. Do not copy `launcher.json`, `enrollment.enc` or `plugins/Theatron/`.
4. Start the new server: it links to the new instance. Content and publications on the old instance are not moved; publish them again on the new one.
5. Delete the old server's folder once the new one works, if you want to remove the old instance.

### Core contract

The launcher talks to the Theatron engine, so `src/shared/core/` holds its own copy of the API types it reads, each with a runtime shape guard. They follow the core snapshot named in `src/shared/core/snapshot.ts`.

`bun run sync:core` copies the core's conformance fixtures (today the Public Address and link code vectors) into `test/fixtures/core/<snapshot>/` from a sibling `../theatron` checkout, and prints which files changed. Set `THEATRON_CORE_DIR` to use another checkout, and pass `--snapshot <date>` to start a new snapshot. It is never needed to build or test; the copied files are committed. The tests in `src/shared/core/` check the codec against those vectors and the sample responses in `test/fixtures/core/samples/` against the guards.

## Repository layout

```
src/
  shared/            IPC contract between main and renderer; the only code both sides import
    core/            the launcher's own types for the core API, plus the Public Address codec
    i18n/            message catalogs (en, it) and the translator, used by main and renderer
  preload/           the preload script that exposes the IPC bridge
  main/              Electron main process, split by domain
    app/             startup, windows, tray, the active instance's host, wiring of the other domains
    instance/        saved instances (profiles), discovery, origins, the active instance
    account/         sign-in, session storage, the one active instance's client
    local-servers/   local server records, lifecycle, files
    paper/           Java, Paper and plugin artifacts, the Paper process and worker
    sharing/         Online Sharing: relay link, front door, Bedrock bridge
    platform/        operating-system helpers shared by the domains
  renderer/          React app, laid out the Bulletproof React way
    app/             composition: providers, routes, screens
    assets/ components/ config/ hooks/ lib/ stores/ types/ utils/ styles/ i18n/
    features/<name>/ api, assets, components, hooks, stores, types, utils
test/                integration and system tests, fixtures
scripts/             build, dev, gate, sync-core-contract
build/icons/        packaging icons
```

## Conventions

- Imports use the `launcher/*` alias for `src/*` (and `launcher-test/*` for `test/*`). Relative imports are an ESLint error in `src/`, `test/` and `scripts/`.
- No `index.ts` barrel files. Import the file that defines the thing.
- One React component per file. File and folder names are kebab-case.
- Unit tests sit next to the code as `*.test.ts`. Tests in `test/` may import `src/`; `src/` never imports `test/`, so tests that need `test/fixtures/` (real sockets, a fake Paper or relay) live in `test/`. `test/*.integration.ts` and `test/*.system.ts` are the slow suites `bun run test:integration` runs; they skip themselves unless their requirements are present (a JDK in `JAVA_HOME` or `LAUNCHER_TEST_JAVA_HOME`, a built relay in `RELAY_BIN`).
- `eslint-plugin-boundaries` enforces the dependency direction:
  - `shared` imports only `shared`; `preload` imports only `preload` and `shared`.
  - Main domains form an acyclic graph. Every domain imports itself, `main/platform` and `shared`; beyond that only `account` may import `instance`, and `local-servers` may import `instance`, `paper` and `sharing`. `main/app` may import every main domain. No other domain imports another: a collaborator that would need one is injected from `main/app` (the consumer declares the port type). The graph is `MAIN_DOMAIN_EDGES` in `eslint.config.js`. Main never imports `renderer` or `preload`.
  - In the renderer, code flows from the shared layers (`components`, `config`, `hooks`, `lib`, `stores`, `types`, `utils`, `assets`, `styles`, `i18n`) to `features` to `app`. A feature imports only itself and the shared layers; the shared layers never import features or `app`. The renderer never imports `main` or `preload`.
  - `renderer/testing` is imported by tests only.
  - `scripts` may import `main` and `shared`.
