# Theatron Launcher

Theatron Launcher is a desktop application for creating and managing local Minecraft servers, then connecting them to a Theatron panel. It uses Electron and runs alongside the local Paper server.

This source preview needs a compatible instance with discovery, desktop sign-in, plugin releases and installation enrollment. [Core 99b5ae6](https://github.com/theatronmc/theatron/tree/99b5ae65097aba4954cd39a77c42dcb2ef2b05f6) runs Studio on port 3391 and the API on 3390. It lacks the discovery and desktop sign-in endpoints. To play locally with that version, follow the [Paper guide](https://github.com/theatronmc/theatron/blob/99b5ae65097aba4954cd39a77c42dcb2ef2b05f6/CONTRIBUTING.md#publish-to-a-local-paper-server). Keep existing installations on their current channel.

Original Launcher code uses [AGPL-3.0-only](LICENSE). Third-party libraries retain their own terms. The Theatron marks identify the project. Please report security issues privately to support@theatronmc.com.

## What the launcher does

- Download compatible Java, Paper, and Theatron plugin artifacts.
- Create and supervise local servers, with console and local file access.
- Connect to a Theatron instance by its panel address, sign in to it through the system browser, and link each local server to it. Several instances can be saved; the launcher works with one at a time.
- Turn on Online Sharing and Bedrock support for a server when the instance offers them.

The launcher talks to the selected instance for sign-in, server enrollment, and visual authoring. Its local server files and processes stay on the user's computer. Online Sharing uses the optional [Theatron Relay](https://github.com/theatronmc/relay).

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
bun run check:contract  # verify the committed protocol vectors
```

The optional integration, conformance and rehearsal suites require a compatible engine test harness, JDK, Relay and plugin artifacts. The public Core preview does not ship that harness. The regular gate uses local fixtures.

The launcher has no instance compiled in. The API origin, the panel origin and the Online Sharing relay all come from the instance's discovery document (`/.well-known/theatron-instance`), read when an instance is added and again each time it becomes active. The build only names the address offered on first run:

| Variable                     | Development build       | `--release` build |
| ---------------------------- | ----------------------- | ----------------- |
| `LAUNCHER_DEFAULT_INSTANCE`  | `http://localhost:5173` | none              |
| `LAUNCHER_LEGACY_API_ORIGIN` | `http://localhost:3000` | none              |

`LAUNCHER_DEFAULT_INSTANCE` is a panel address, written into `dist/main/config.json` as `defaultInstance`. Without one, the first run asks for an address. `LAUNCHER_LEGACY_API_ORIGIN` is the API origin that earlier launchers, built for one instance, were compiled with; it is kept in `config.json` as `legacyApiOrigin`, so their saved session and their local servers can move to the right instance (see [docs/instances.md](docs/instances.md)). Addresses must be HTTPS, or HTTP on loopback.

An unpackaged launcher also reads `LAUNCHER_DEFAULT_INSTANCE` when it starts, and `LAUNCHER_RELAY_CA`, a PEM file trusted for the relay's certificate. Packaged builds ignore both.

`bun run package:mac` and `bun run package:win` run a `--release` build and write the unsigned installers into `release/`.

### Releases

This repository builds development packages. Installers built from source carry no developer signature: macOS Gatekeeper and Windows SmartScreen warn when opening them, and there is no automatic update or app-store listing. [docs/releasing.md](docs/releasing.md) describes what the build does today and the planned path to reproducible, attested and signed releases.

### Instances

The launcher saves several instances and works with one at a time. Each instance has its own sign-in and its own local servers, and a profile is never moved to another address on its own. Adding an instance reads its discovery document and refuses anything that is not a compatible Theatron instance; switching is refused while a server of the active instance is running; removing an instance is refused while local servers belong to it. Servers and sessions from an earlier launcher are bound to their instance at the first start, with a backup, and can be rolled back.

See [docs/instances.md](docs/instances.md) for the checks, the profile statuses (ready, offline, blocked, problem), signing out, address changes, the earlier-launcher migration and rollback, moving a server to another instance, and development setup.

### Core contract

The launcher talks to the Theatron engine, so `src/shared/core/` holds its own copy of the API types it reads, each with a runtime shape guard. They follow the core snapshot named in `src/shared/core/snapshot.ts`.

The link-code and Public Address samples in `test/fixtures/core/` are synthetic. The gate checks their SHA-256 digests and tests the codecs against them. Coordinate protocol updates with the [Relay](https://github.com/theatronmc/relay) maintainers. Update the snapshot date, fixtures and digests together.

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
scripts/             build, dev, gate, contract checks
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
