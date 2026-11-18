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

`LAUNCHER_DEFAULT_INSTANCE` is a panel address, written into `dist/main/config.json` as `defaultInstance`. Without one, the first run asks for an address. `LAUNCHER_LEGACY_API_ORIGIN` is the API origin that earlier launchers, built for one instance, were compiled with; it is kept in `config.json` as `legacyApiOrigin` for one release, so their saved session can move to the right instance (see below). Addresses must be HTTPS, or HTTP on loopback.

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

Each profile keeps its sign-in in its own `profiles/<id>/session.enc`, encrypted by the operating system: the refresh token, the last verified account and workspaces, and the selected workspace. An instance is saved once: adding the same instance again selects its profile. A `profiles.json` that cannot be read is renamed to `profiles.json.corrupt-<time>` and the launcher says so; it is never overwritten.

When a profile becomes active, and at every start, its panel address is discovered again. The same instance updates the saved document. A different instance at that address blocks the profile: nothing is sent to it until the address serves the original instance again or the profile is removed. An unreachable instance stays active as offline, with its session. Switching instance ends a pending browser sign-in and cancels the requests in flight before the next instance's client is built. It is refused while a local server runs. Removing a profile deletes its directory, which signs out on this computer.

**Upgrading an earlier launcher.** Earlier launchers kept one `session.enc` at the top of the data directory, for the instance they were built for. At the first start of this version, if the build has a default instance and its discovery document declares the same API origin as `legacyApiOrigin`, the file is moved (not copied) into that instance's profile, which becomes active. If there is no default instance, the API origins differ, or that profile already has a session, the file stays where it is and the user signs in again; the launcher logs which case applied and does not look again. If the instance cannot be reached, nothing changes and the move is tried at the next start. The file is never deleted.

Going back to an earlier version after the move finds no `session.enc` at the top of the data directory, so it asks to sign in again. The moved session stays in the profile for when the newer version runs again.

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
    app/             startup, windows, tray, wiring of the other domains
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
