# Theatron Launcher

Theatron Launcher is a desktop application for creating and managing local Minecraft servers, then connecting them to a Theatron panel. It uses Electron and runs alongside the local Paper server.

> **Availability:** The launcher builds and runs from a checkout (`bun install`, `bun run dev`). There are no published installers yet, and installers built from source are not signed with a developer certificate and not notarized. App-store distribution is not available. See [Releases](#releases).

## What the launcher does

- Download compatible Java, Paper, and Theatron plugin artifacts.
- Create and supervise local servers, with console and local file access.
- Connect to a Theatron instance by its panel address, sign in to it through the system browser, and link each local server to it. Several instances can be saved; the launcher works with one at a time.
- Turn on Online Sharing and Bedrock support for a server when the instance offers them.

The launcher talks to that [Theatron engine and panel](https://github.com/theatronmc/theatron) for sign-in, server enrollment, and visual authoring. Its local server files and processes stay on the user's computer. Online Sharing uses the optional [Theatron Relay](https://github.com/theatronmc/relay).

### Supported platforms

| Platform    | Build                                        | Requires                    |
| ----------- | -------------------------------------------- | --------------------------- |
| macOS       | universal DMG, ad-hoc signed (`package:mac`) | macOS 13 (Ventura) or later |
| Windows x64 | NSIS installer, unsigned (`package:win`)     | Windows 10 or later         |

The minimums are Electron 44's own. There is no Linux build.

For the product, visit [theatronmc.com](https://theatronmc.com).

## Development

Requirements: [Bun](https://bun.sh) 1.3.11 (the version in `packageManager`). Electron is installed as a dependency.

```sh
bun install
bun run dev          # build, start Electron, rebuild and restart on changes
bun run gate         # format:check, typecheck, lint, test, build; stops at the first failure
bun run test         # unit tests next to the code, plus test/*.test.ts; reports no skips, and runs only the current platform's `*.posix.test.ts` or `*.win32.test.ts` files
bun run test:integration   # tests that need a JDK 21+ (LAUNCHER_TEST_JAVA_HOME or JAVA_HOME), a LAN address, the relay binary (built with cargo build in ../relay when missing, or RELAY_BIN) and a plugin jar built in the core checkout; lists whatever is missing and exits 1
bun run test:conformance   # Online Sharing across two engines and two relays; needs the relay built too, plus Docker and a core checkout (docs/online-sharing-conformance.md)
bun run test:rehearsal     # a real Paper and plugin against the core's `bun run rehearsal:launcher` engine (LAUNCHER_FULL_FIXTURE_ROOT)
```

The launcher has no instance compiled in. The API origin, the panel origin and the Online Sharing relay all come from the instance's discovery document (`/.well-known/theatron-instance`), read when an instance is added and again each time it becomes active. The build only names the address offered on first run:

| Variable                     | Development build       | `--release` build |
| ---------------------------- | ----------------------- | ----------------- |
| `LAUNCHER_DEFAULT_INSTANCE`  | `http://localhost:5173` | none              |
| `LAUNCHER_LEGACY_API_ORIGIN` | `http://localhost:3000` | none              |

`LAUNCHER_DEFAULT_INSTANCE` is a panel address, written into `dist/main/config.json` as `defaultInstance`. Without one, the first run asks for an address. `LAUNCHER_LEGACY_API_ORIGIN` is the API origin that earlier launchers, built for one instance, were compiled with; it is kept in `config.json` as `legacyApiOrigin`, so their saved session and their local servers can move to the right instance (see [docs/instances.md](docs/instances.md)). Addresses must be HTTPS, or HTTP on loopback.

An unpackaged launcher also reads `LAUNCHER_DEFAULT_INSTANCE` when it starts, and `LAUNCHER_RELAY_CA`, a PEM file trusted for the relay's certificate. Packaged builds ignore both.

`bun run package:mac` and `bun run package:win` run a `--release` build and write the unsigned installers into `release/`.

### Releases

No release has been published. Installers built from source carry no developer signature: macOS Gatekeeper and Windows SmartScreen warn when opening them, and there is no automatic update or app-store listing. [docs/releasing.md](docs/releasing.md) describes what the build does today and the planned path to reproducible, attested and signed releases.

### Instances

The launcher saves several instances and works with one at a time. Each instance has its own sign-in and its own local servers, and a profile is never moved to another address on its own. Adding an instance reads its discovery document and refuses anything that is not a compatible Theatron instance; switching is refused while a server of the active instance is running; removing an instance is refused while local servers belong to it. Servers and sessions from an earlier launcher are bound to their instance at the first start, with a backup, and can be rolled back.

See [docs/instances.md](docs/instances.md) for the checks, the profile statuses (ready, offline, blocked, problem), signing out, address changes, the earlier-launcher migration and rollback, moving a server to another instance, and development setup.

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
build/icons/         packaging icons
docs/                instances, release and Online Sharing conformance documentation
```

## Conventions

- Imports use the `launcher/*` alias for `src/*` (`launcher-test/*` for `test/*` and `launcher-scripts/*` for `scripts/*`). Relative imports are an ESLint error in `src/`, `test/` and `scripts/`.
- No `index.ts` barrel files. Import the file that defines the thing.
- One React component per file. File and folder names are kebab-case.
- Unit tests sit next to the code as `*.test.ts`. Tests in `test/` may import `src/`; `src/` never imports `test/`, so tests that need `test/fixtures/` (real sockets, a fake Paper or relay) live in `test/`. `test/*.integration.ts` and `test/*.system.ts` are the suites that need a JDK, a LAN address, a built relay or the real Paper plugin; `bun run test:integration` checks those first, lists what is missing and exits non-zero, and `test/*.integration.ts` files also fail with a message of their own when run directly. Nothing is skipped: the default suite never contains such a test. Platform-specific tests are separate files, `*.posix.*` (macOS and Linux) and `*.win32.*` (Windows), and both runners register only the current platform's. CI runs `bun run gate` (the default suite) on `macos-latest` and `windows-latest`, so macOS runs the POSIX files and Windows the Windows ones (none yet). `test:integration` and `test:conformance` are run by hand; no CI runner covers them yet. The Java-launch test runs its code under `node`, the runtime the launcher uses, which must be on the `PATH`.
- `eslint-plugin-boundaries` enforces the dependency direction:
  - `shared` imports only `shared`; `preload` imports only `preload` and `shared`.
  - Main domains form an acyclic graph. Every domain imports itself, `main/platform` and `shared`; beyond that only `account` may import `instance`, and `local-servers` may import `instance`, `paper` and `sharing`. `main/app` may import every main domain. No other domain imports another: a collaborator that would need one is injected from `main/app` (the consumer declares the port type). The graph is `MAIN_DOMAIN_EDGES` in `eslint.config.js`. Main never imports `renderer` or `preload`.
  - In the renderer, code flows from the shared layers (`components`, `config`, `hooks`, `lib`, `stores`, `types`, `utils`, `assets`, `styles`, `i18n`) to `features` to `app`. A feature imports only itself and the shared layers; the shared layers never import features or `app`. The renderer never imports `main` or `preload`.
  - `renderer/testing` is imported by tests only.
  - `scripts` may import `main` and `shared`.
