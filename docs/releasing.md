# Releasing the launcher

This page separates what the build does today from what is planned. Planned items are a design, not a promise: nothing under "Planned" exists in this repository yet.

## Today

No release has been published. `bun run package:mac` and `bun run package:win` build installers from a checkout:

| Script                | Output in `release/`                                          | Signing                                                             |
| --------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------- |
| `bun run package:mac` | `Theatron-Launcher-<version>-mac-universal.dmg` (x64 + arm64) | ad-hoc only (`identity: "-"`), no hardened runtime, no notarization |
| `bun run package:win` | `Theatron-Launcher-<version>-windows-x64-setup.exe` (NSIS)    | none (`signExecutable: false`)                                      |

Both scripts run `bun scripts/build.ts --release` first, then `electron-builder` with `--publish never`. There is no CI job that packages, no checksums file, no provenance and no update feed.

### Build variables

`scripts/build.ts` writes `dist/main/config.json` with what the build compiled in. A `--release` build has no defaults, so an unconfigured release offers no instance on first run:

| Variable                     | Development build       | `--release` build | Written as                                                                                                                       |
| ---------------------------- | ----------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `LAUNCHER_DEFAULT_INSTANCE`  | `http://localhost:5173` | none              | `defaultInstance`: the panel address offered on first run. Without one, the first run asks for an address.                       |
| `LAUNCHER_LEGACY_API_ORIGIN` | `http://localhost:3000` | none              | `legacyApiOrigin`: the API origin earlier launchers were built for, used to bind their saved session and servers to an instance. |

Both must be HTTPS, or HTTP on loopback; the build fails otherwise. The instance's API origin, panel origin and relay come from its discovery document at run time, not from the build. See [instances.md](instances.md) for how `legacyApiOrigin` is used.

### Installing an unsigned build

- **macOS.** Gatekeeper refuses an app it cannot attribute to an identified developer. Open the DMG, drag the app to Applications, then try to open it. On macOS 15 and later, allow it from System Settings, Privacy & Security, Open Anyway. On earlier versions, Control-click (right-click) the app, choose Open, and confirm.
- **Windows.** SmartScreen shows "Windows protected your PC". Choose "More info", then "Run anyway".

These warnings are expected for every unsigned build and disappear only with the signing stages below.

### Platform support

| Platform | Support                              |
| -------- | ------------------------------------ |
| macOS    | 13 (Ventura) or later, universal DMG |
| Windows  | 10 or later, x64 only                |
| Linux    | no build                             |

The minimums follow Electron 44. Windows on Arm and Linux are not built; Linux could be considered as a later stage once there is a packaging format worth supporting and someone to test it. No promise is made.

## Reproducible builds

The goal is that someone can build a tagged commit and show that the application code in their installer is the same as the published one.

**In place today: pinned inputs.** The Bun version is pinned in `packageManager` (and in CI), every dependency in `package.json` is an exact version, and `bun.lock` is committed. A release build should use `bun install --frozen-lockfile` and a clean checkout.

**Planned.** Set `SOURCE_DATE_EPOCH` to the commit time of the tagged commit when building, so any tool that honours it embeds a stable timestamp. Build on the same runner image and OS version each time. Do not depend on anything outside the lockfile at build time (the Electron binaries are downloaded by `electron-builder`; their version is pinned by `electron` in `package.json`, and their checksums should be verified).

**What is not deterministic, and how to compare.** The installer wrappers are not expected to be byte-identical between builds: the DMG is a disk image carrying filesystem timestamps and layout, the NSIS installer embeds build-time data, and a universal macOS build merges two architectures. Two builds are compared by what is inside, not by the wrapper hash:

1. Build the same commit twice, on two machines or two runs.
2. From each build, take the packaged `app.asar`. In an unpacked directory build (`electron-builder --dir`) it is under `resources/`; from a DMG or installer, extract it from the installed application.
3. Extract each archive (`npx @electron/asar extract app.asar out/`) and hash every file (`find out -type f -print0 | sort -z | xargs -0 shasum -a 256`). Compare the two lists with `diff`.
4. Differences in `dist/` point at the build (bundler output, `config.json`); differences only in `package.json` metadata or timestamps are the wrapper leaking in.

The asar header also stores an integrity hash that the `enableEmbeddedAsarIntegrityValidation` fuse checks at run time, so identical extracted contents are the meaningful equivalence, and a script for the procedure is not required yet. If the comparison turns up a difference that cannot be pinned (for example a bundler emitting a path or a time), fix it in the build before relying on the procedure.

The Electron runtime and the native shell around the asar are the same pinned Electron release in both builds; they differ only by signature once signing exists, which is expected.

## Planned: provenance

- **Built in CI from a tag.** Releases are built by a workflow that runs on a pushed version tag, on clean runners, with the same `--frozen-lockfile` install the gate uses. Nothing is built on a developer machine for publication.
- **Source revision in the app.** `package.json` already carries the version. Proposal: `scripts/build.ts` also writes the git revision into `dist/main/config.json` (for example `source: { revision }`), skipped without error outside a git checkout, so a running build can report exactly which commit it came from, for example in an about or diagnostics view. This is a proposal and is not implemented.
- **Checksums.** Each release publishes a `SHA256SUMS` file listing every installer, so a download can be verified with `shasum -a 256 -c` (or `Get-FileHash` on Windows).
- **Attestation.** Each release artifact gets a build provenance attestation (SLSA-style) through GitHub artifact attestations, which signs a statement with Sigstore tying the artifact's digest to the repository, workflow and commit. A downloaded installer can then be checked with `gh attestation verify`. The attestation says where an artifact was built; it does not replace code signing, which tells the operating system who published it.

## Planned: staged signing

Signing is staged so that each step can be verified before depending on it. Each stage is only claimed in the README and in release notes once a release actually has it.

### Stage 1: unsigned (today)

As above: unsigned or ad-hoc-signed installers, the OS warnings documented, checksums and attestations once the CI release job exists. Distribution is manual download.

### Stage 2: platform signing

**Windows.** Sign the installer and the application executable with an Authenticode certificate, with a trusted timestamp. In `package.json` this means removing `win.signExecutable: false` and configuring the certificate (an OV or EV code-signing certificate, or a cloud signing service). A new certificate builds SmartScreen reputation over time; an EV certificate gets it sooner. The key must stay out of the repository and be available only to the release workflow.

**macOS.** Sign with a Developer ID Application certificate, enable the hardened runtime, and notarize with Apple, then staple the ticket. In `package.json`:

- `mac.identity`: the Developer ID identity instead of `"-"`;
- `mac.hardenedRuntime: true`;
- `mac.notarize`: enabled, using notarization credentials supplied by the release workflow, not committed;
- `mac.entitlements` and `mac.entitlementsInherit`: a plist for the main app and one inherited by helper processes. The launcher spawns a JVM for Paper and relies on the Electron runtime to run its worker, so the entitlements need review. A hardened runtime Electron app normally needs only the JIT-related entitlements Electron itself requires; anything broader (disabling library validation, allowing unsigned memory) should be added only if a test shows it is needed.

**The `runAsNode` fuse.** `electronFuses.runAsNode` is currently `true` because the Paper supervisor starts its worker by running the Electron binary as Node (`ELECTRON_RUN_AS_NODE=1` in `src/main/paper/paper-process.ts`). With that fuse on, anyone who can run the signed binary with that variable can execute arbitrary JavaScript under the app's signature and entitlements. That is acceptable for an unsigned build but weakens a signed, notarized one. Not done: the worker should move to Electron's `utilityProcess`, after which the fuse can be turned off. Stage 2 for macOS should wait for that change.

**Update feed (prerequisite note).** Automatic updates on macOS require signed builds, so no updater is shipped before this stage.

### Stage 3: app stores

Not planned as a commitment; an honest evaluation:

- **Mac App Store.** Requires the app sandbox. The launcher downloads and runs Java and Paper as child processes, writes server folders in a data directory of its own choosing and opens ports on the local network. The sandbox forbids executing downloaded binaries and restricts file access to the app container and user-selected locations. This is likely a blocker for the product as designed, not a configuration detail. A store build would at best be a reduced edition.
- **Microsoft Store (MSIX).** Packaged apps run with file-system virtualization and different install semantics; running a downloaded JVM and keeping server worlds in user-visible folders needs testing before any claim. It is more plausible than the Mac App Store but unproven.
- **Linux stores** are out of scope while there is no Linux build.

Direct download with Developer ID and Authenticode (stage 2) is the realistic distribution route; stores are revisited only if the sandbox constraints can be met.

## Planned: update metadata

Until signed builds exist, updates are manual: download the new installer. After stage 2, publish a versioned update feed next to each release: either the files `electron-updater` consumes (`latest.yml` for Windows and `latest-mac.yml` for macOS, produced by `electron-builder` when publishing is enabled) or a small static JSON document listing version, platform, URL, SHA-256 and release notes. Whichever is chosen, the feed must name only artifacts that carry their checksum, and the launcher must verify it before installing. Auto-update is added to the app only once the feed exists and macOS builds are signed; the current packaging scripts pass `--publish never`.

## Compatibility with hosted distribution

Hosted builds are produced from this same source. They differ from a public build only by the two build variables above: `LAUNCHER_DEFAULT_INSTANCE` set to the hosted panel and `LAUNCHER_LEGACY_API_ORIGIN` set to the API origin that earlier hosted launchers were compiled for, so their saved sessions and local servers are bound to the hosted instance at first start. There is no fork, patch or second configuration file, and the instance's endpoints still come from its discovery document. Hosted distribution continues unchanged until the public path above has been qualified. A public release is a build with no variables, which asks for an instance address on first run.

## Not verified here

Items stated from general knowledge of the tools rather than from this repository: which timestamps electron-builder, the DMG and the NSIS installer embed, whether electron-builder honours `SOURCE_DATE_EPOCH`, the exact entitlements a hardened Electron app that spawns a JVM needs, and the operating-system minimums, which are Electron's own. Each should be confirmed with a trial build before it is relied on.
