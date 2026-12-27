# Distribution & file-type registration

What PicTrain ships per OS, how each artifact is built, and how each one makes
PicTrain selectable for image files ("Open with …"). Dependency/update
policy: [ADR-00002](adr/00002-exact-pin-dependency-policy.md); the release
path: [ADR-00010](adr/00010-main-only-branch-tag-driven-releases.md).

## Artifacts per OS

`tauri build` produces the targets applicable to the host OS (targets from
other platforms are skipped silently):

| OS | Artifacts | Location |
|---|---|---|
| Linux | `.deb`, `.rpm`, `.AppImage`, pacman `PKGBUILD` + source `.tar.gz` | `src-tauri/target/release/bundle/` |
| macOS | `.app`, `.dmg` | `src-tauri/target/release/bundle/` |
| Windows | `.msi`, `.exe` (NSIS installer) | `src-tauri/target/release/bundle/` |

Notes:

- The deb/rpm/pacman packages are distro-native: they declare dependencies on
  the system GTK/WebKit libraries (the package manager installs them). The
  AppImage is self-contained (it bundles WebKit itself).
- The pacman target generates a **source** PKGBUILD (AUR-style); build it with
  `makepkg` — it is not a binary package.
- macOS and Windows artifacts can only be built on their own OS.

## Supported image types

PicTrain registers exactly the formats it can decode (the `image` crate's
extension map plus the HEIC family, case-insensitive):

| Format | Extensions | MIME type |
|---|---|---|
| JPEG | `jpg`, `jpeg`, `jfif` | `image/jpeg` |
| PNG | `png`, `apng` | `image/png` |
| TIFF | `tif`, `tiff` | `image/tiff` |
| GIF | `gif` | `image/gif` |
| WebP | `webp` | `image/webp` |
| BMP | `bmp` | `image/bmp` |
| ICO | `ico` | `image/vnd.microsoft.icon` |
| HEIC | `heic` | `image/heic` |
| HEIF | `heif`, `hif` | `image/heif` |

Formats PicTrain does *not* decode (AVIF, SVG, …) are deliberately
not registered — registration must never advertise files the app cannot open.

### HEIC/HEIF support (PT-23)

HEIC/HEIF photos (iPhones' default format) are decoded by the pure-Rust
[`heifer`](https://crates.io/crates/heifer) crate (MIT OR Apache-2.0 — no C
dependencies, nothing native to bundle). No webview can render HEIC on any
platform, so the backend transcodes each photo to a JPEG viewing copy
(quality 90, converted to sRGB) on first display and caches it under
`<cache_dir>/pictrain/full/` — that folder follows the same `cachePolicy`
limits and Clear-cache action as the thumbnail cache (see
[settings.md](settings.md)). Thumbnails prefer the photo's embedded preview
item (`thmb`) when present (~3 ms, no HEVC decode); the full decode is the
fallback. The first view of a HEIC therefore pays decode + JPEG encode
(~0.3 s for a 12 MP photo), repeats are cache hits.

**HEVC patent note:** HEIC images are coded with HEVC/H.265, which is
covered by patents (MPEG LA / Access Advance pools). Decoding HEIC — with
any implementation, `heifer` included — may implicate those patents
depending on jurisdiction and distribution. `heifer`'s own stance: "users
are responsible for patent licensing where they live." PicTrain surfaces the
same disclaimer; this is not legal advice.

## How registration works per platform

The single source of truth is `bundle.fileAssociations` in
`src-tauri/tauri.conf.json`. Each platform's mechanism derives from it:

- **deb / rpm / pacman** — the package installs a `.desktop` entry with a
  `MimeType=` list and `Exec=pictrain %F`. After installation the desktop
  environment lists PicTrain for the registered types.
- **AppImage** — the AppImage carries the same desktop file at its root, but
  an AppImage registers nothing by itself. PicTrain therefore **self-registers
  at launch** (see below).
- **macOS (.app/.dmg)** — `CFBundleDocumentTypes` + `LSItemContentTypes` in
  the bundle's Info.plist (role `Viewer`, rank `Default`). Files opened via
  Finder arrive as a `RunEvent::Opened` event: warm opens are routed straight
  into the open flow, cold opens are merged into the startup paths (the event
  can land before the frontend has loaded). macOS builds themselves land with
  the distribution step.
- **Windows (MSI and NSIS)** — the installer registers the extensions as
  ProgId/handler entries (MSI: advertised WiX `ProgId`/`Extension`; NSIS:
  `Software\Classes` writes via `APP_ASSOCIATE`). Both clean up on uninstall.

## AppImage self-registration (Linux)

When launched as an AppImage (the `APPIMAGE` env var is set), PicTrain writes
and refreshes a **user-level** desktop entry — no root required:

- Entry: `~/.local/share/applications/com.pictrain.viewer.desktop`
  (identifier-based name — it never collides with the system
  `PicTrain.desktop` installed by a deb/rpm package).
- Icon: `~/.local/share/icons/hicolor/512x512/apps/com.pictrain.viewer.png`.
- The entry is rewritten whenever its content would differ — e.g. after the
  AppImage file is renamed or updated — so the `Exec=` path can never go
  stale. When PicTrain runs *not* as an AppImage and the entry's target no
  longer exists, the entry is removed (self-heal).
- `update-desktop-database` is run best-effort so desktop environments pick
  the entry up immediately.
- Older versions registered under `com.pictrain.app.*` (the identifier was
  renamed to follow Apple's reverse-DNS convention); those files are removed
  automatically on the next launch, so no duplicate entries remain.

To undo the registration: delete the two files above (or disable it by
removing the entry — PicTrain re-creates it on the next AppImage launch).

## Canonical AppImage filename (Linux, PT-55)

The Tauri updater replaces an AppImage **in place** — the file the app runs
from is overwritten with the new version — so a versioned download name
(`PicTrain_1.0.0-rc.4_amd64.AppImage`) would survive every update forever.

PicTrain therefore gives its AppImage a canonical, version-free name:
`PicTrain-<arch>.AppImage` — `PicTrain-amd64.AppImage` on x86_64 (the same
architecture token the AppImage/deb release assets use),
`PicTrain-aarch64.AppImage` on ARM64. On the first launch of a build that
carries this, a stale-named AppImage is renamed and the app relaunches once
from the new path (no visible double-start, just a slightly longer first
launch); every later launch keeps the name. The rename never replaces an
existing file of the canonical name, skips symlinked launch paths, and every
failure path just logs and continues — the app always starts, under whatever
name its file currently has.

Release asset names are produced by tauri-bundler and keep its conventions
(`PicTrain_<version>_amd64.AppImage`); only the *installed* file gets the
canonical name.

## Linux: single instance and the Wayland switcher icon (PT-51, PT-52)

### Single instance and the `%F` hand-off

Launching PicTrain a second time (opening a folder or file while it is running)
opens a new window **inside the running instance** instead of starting a second
process. `src-tauri/src/single_instance.rs` implements this before the second
process reaches GTK/Tauri:

- the first instance binds a unix socket in `$XDG_RUNTIME_DIR`
  (`pictrain-single-instance.sock`, debug builds use a `-debug` suffix);
- a second launch hands its startup paths to the running instance over that
  socket and exits;
- the running instance opens a new window (`main-2`, `main-3`, …) and delivers
  the paths to its frontend through the existing `file-opened` event — so
  "open a folder/file while PicTrain is running" keeps opening a window with
  those images, now inside one process.

Degraded modes are safe: no `$XDG_RUNTIME_DIR`, a bind conflict with a live
primary, or the E2E test builds (`TAURI_WEBDRIVER_PORT`) disable the hand-off
and PicTrain behaves like before PT-51 (one process per launch). Closing the
last window exits the app, as before; closing one of several only releases that
window's resources (saved window state belongs to the main window, the cache is
cleared on exit only with the last window, sleep inhibition is per window).

### The switcher icon on Wayland: a known stack limitation (PT-52)

KDE's app switcher (Alt+Tab / Overview) shows PicTrain's window with the
generic orange "W" Wayland fallback icon instead of the app icon. This is
**not fixable on the current window stack** (Tauri 2.13 / tao 0.38 / GTK3) and
is tracked with full evidence and revisit conditions in
[known-issues.md](known-issues.md). Short version:

- KWin resolves the switcher icon in this precedence: a client-provided icon
  via the `xdg_toplevel_icon_v1` protocol → the icon of the `.desktop` file
  matched by the surface's xdg `app_id` → the themed `wayland` fallback.
- Our stack can provide neither of the first two: GTK3 (3.24) never sends
  `xdg_toplevel.set_app_id` — verified with `WAYLAND_DEBUG=1` on a build that
  had `app.enableGTKAppId` active (the flag registers GApplication on the
  session bus but produces no app_id) — and GTK3 exposes no icon-protocol API.
  Tauri's `enableGTKAppId` flag was therefore removed again in PT-52: on this
  stack it only added a session-bus registration and bought nothing.
- The titlebar icon, the menu entry and "Open with" are unaffected — they use
  the desktop entry and the GTK window icon directly.
- Toolkits that set their own Wayland identity (Qt, Chromium/Electron) do not
  hit this; PicTrain's stack does.

## PicTrain never sets itself as the default

On every platform PicTrain only makes itself a **candidate** for the
registered types. Choosing the default application is always a deliberate
user action:

- **KDE Plasma**: right-click an image → *Open With* → *PicTrain* (optionally
  *Set as default*), or *System Settings → Default Applications*.
- **GNOME**: right-click → *Open With Other Application*; per-type defaults in
  *Default Apps*.
- **Windows**: right-click → *Open with* → *Choose another app* → *Always*;
  per-type defaults in *Settings → Apps → Default apps*. Windows protects
  these choices — no application can set them programmatically.
- **macOS**: right-click → *Open With* → *PicTrain* (hold Option for *Always
  Open With*), or *Get Info → Open with → Change All*.

## Building

```bash
npm run tauri build          # host OS targets (see table above)
```

The E2E test builds (`npm run test:e2e*`) use plain `cargo build` and never
touch the bundle targets.

### CI builds (GitHub Actions)

Two workflows under `.github/workflows/` build every platform automatically
— macOS and Windows artifacts can only be built on their own OS, and the
runners provide them:

| Workflow | Trigger | Result |
|---|---|---|
| `release.yml` | push a `v*` tag | all platforms → **draft** GitHub Release with every bundle |
| `dev-build.yml` | manual — Actions tab → *Dev build* → *Run workflow* (release or debug profile) | all platforms → downloadable **workflow artifacts**, no release |
| `ci.yml` | push to `main` + every PR | fast-tier verification (tests, clippy, fmt, versions, PR commit lints) — no artifacts |
| `pr-title.yml` | every PR | lints the PR title — the squash-merge commit is the changelog entry |

A nightly schedule exists in `dev-build.yml` but is **disabled** (commented
out); uncomment the `schedule:` block to build `main` daily (artifacts only).

Artifacts per runner:

| Runner | Artifacts |
|---|---|
| `ubuntu-22.04` | `.deb`, `.rpm`, `.AppImage` + pacman `PKGBUILD`, `SRCINFO`, source `.tar.gz` + CycloneDX SBOMs (Rust + npm, PT-36) |
| `macos-latest` (Apple Silicon) | `.app.tar.gz` + `.dmg` (aarch64) |
| `macos-latest` (Intel, cross-built) | `.app.tar.gz` + `.dmg` (x64) |
| `windows-latest` | `.msi` (WiX) + `.exe` (NSIS) |

Notes:

- The release workflow creates the draft release **once** up front (a
  dedicated `create-release` job) and the build matrix uploads into it.
  Per-job find-or-create would race between near-simultaneous jobs
  (tauri-apps/tauri-action#914) and split the assets across duplicate
  releases — observed during the first v0.1.0 run.
- The pacman bundle is attached to the release separately: tauri-action does
  not detect it. It stays a **source** package (AUR-style) — `makepkg`
  builds it downstream.
- The tag build fails fast when the tag does not match the app version. The
  version lives in `package.json`, `src-tauri/Cargo.toml` and
  `src-tauri/tauri.conf.json` — keep all three in sync (see below).
- Every action is SHA-pinned; Dependabot (`.github/dependabot.yml`,
  `github-actions` ecosystem only) opens weekly update PRs. The cargo/npm
  ecosystems are deliberately excluded — the project pins its toolchain and
  Tauri versions by hand (AGENTS.md).

### Cutting a release

The full procedure — SemVer policy, version proposal, dependency review,
the RC cycle, changelog generation and the publish gates — lives in
**[docs/release.md](release.md)** (the PT-29 runbook). Short version:
`npm run release:version -- X.Y.Z` + `npm run release:changelog -- X.Y.Z`,
commit, tag `vX.Y.Z`, push — CI builds all platforms into a **draft**
release (generated notes); review with the checklists below ("Release
verification"), then publish.

## Unsigned builds (first launch)

macOS and Windows builds are **not code-signed** — a deliberate decision
(PT-16, below), not an oversight. Gatekeeper/SmartScreen warnings are
expected OS behavior — not a corrupted download, and not a PicTrain bug:

- **macOS** — recent versions report *"PicTrain.app is damaged and can't be
  opened"* (older versions: *"cannot be opened because the developer cannot
  be verified"*). Fix: remove the quarantine flag, then allow it once:

  ```bash
  xattr -dr com.apple.quarantine /Applications/PicTrain.app
  ```

  Then right-click → **Open** (or System Settings → Privacy & Security →
  *Open Anyway*). Field-verified on Apple Silicon (M1); applies to Intel.
- **Windows** — SmartScreen shows *"Windows protected your PC"* →
  **More info** → **Run anyway**.

Locally built apps are unaffected — the quarantine flag only lands on files
downloaded from the internet. The README carries the same guidance
prominently ("First launch — unsigned builds").

### Why PicTrain is not code-signed (PT-16)

Removing the launch warnings requires paid infrastructure on every platform
that warns — and on Linux no such warning exists at all. Analyzed
2026-12-19 against the current Tauri signing docs:

| Platform | Warning | What would remove it | Verdict |
|---|---|---|---|
| macOS | Gatekeeper | Apple Developer account (**$99/yr**) + Developer ID signing + notarization; the free Apple tier cannot notarize, so the app would still show as unverified | Out of scope — not worth it |
| Windows | SmartScreen | A CA certificate — OV (~$100–500/yr, SmartScreen reputation builds over time), EV (instant trust, pricier) or Azure Trusted Signing (~$10/mo; verify current prices). Self-signed certs are pointless — "Unknown publisher" | Deferred — costs money |
| Linux | **none** | GPG-signing the AppImage is free (Tauri bundler-native `SIGN` / `SIGN_KEY` / `APPIMAGETOOL_SIGN_PASSPHRASE` env vars embed the signature) but is optional provenance, not warning removal — there is no warning to remove | Deprioritized — nothing to fix |

Known cost of the decision: Windows 11 *Smart App Control*, when enabled by
the user, blocks unsigned apps outright (no "Run anyway" escape — the only
workaround is turning Smart App Control off).

The decision is revisited only if budget allows — then Windows first (the
only warning with a real fix), with signing secrets in a GitHub environment
with required reviewers (see the placeholder in `.github/workflows/release.yml`).

**Rescope (2026-12-19)**: PT-16 was rescoped from "code signing" to
**Sigstore artifact provenance** — the verdicts above stand (traditional
signing stays rejected), and the rescoped ticket delivers the attestation
work in the next section instead.

### App updates use minisign (PT-5 — shipped)

In-app updates (PT-5, shipped in this release cycle) do **not** depend on any
of the above. The Tauri updater signs every update artifact (AppImage, deb,
rpm, NSIS, MSI, `.app.tar.gz`) with its own **minisign keypair** (generated
by `tauri signer generate`): the public key is embedded in the app
(`plugins.updater.pubkey` in `tauri.conf.json`), the private key lives only
in the protected **`updater-signing` GitHub environment**
(`TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets;
the environment's deployment rule allows `v*` tags only — see
[release.md](release.md)). Verification **cannot be disabled** — a tampered
update is rejected before installation, regardless of OS code signing — and
every bundle is **version-bound** (`requireSignedVersion`: the signature's
trusted comment carries the version it was built for, so an older bundle can
never be paired with a newer manifest entry). OS signing and updater signing
are independent trust mechanisms with separate keys; code signing never
gates the updater.

- **Update feed**: `https://github.com/ursweiss/PicTrain/releases/latest/download/latest.json`
  — a static manifest tauri-action generates and merges across the four
  platform jobs. Pre-releases (RCs) are excluded from `releases/latest`, so
  stable installs never receive an RC through the updater.
- **Platform gating** (backend detection, `update_support.rs`): AppImage
  (in-place replacement, no root), deb/rpm (`dpkg -i` / `rpm -U` behind an
  admin prompt — the packages come straight from the release, not from a
  system repository), Windows NSIS/MSI (the installer re-runs and restarts
  the app). pacman/AUR and dev/E2E builds get no in-place update — the
  Updates tab says so. macOS is enabled behind an explicit acknowledgment:
  the swap is signature-verified and failure-safe, but unsigned builds may
  need a manual "Open Anyway" approval after an update (see the first-launch
  notes above).
- **UI**: Settings → Updates tab (interval, manual check, download progress,
  raw-error details with a copy button) plus a General-tab banner and a red
  dot on both settings buttons while an update is available. Indicator-only
  by design — no startup popups, no auto-download.
- **Local builds**: with the pubkey configured, `tauri build` refuses to
  sign without the private key — build locally with
  `npm run tauri -- build -- --no-sign` (bundles without signatures; CI is
  the only signing environment).

The minisign private key is the project's most critical secret: losing it
means **no future updates can be published to existing installs** — it is
generated once, backed up offline, and never rotated casually (the custody
runbook lives in [release.md](release.md)).

### Artifact provenance — Sigstore attestations (PT-16)

Every release artifact carries a **GitHub Artifact Attestation**
(Sigstore-backed SLSA build provenance), generated by `actions/attest` in
`release.yml` for each platform's bundles (deb, rpm, AppImage, pacman source
tarball, app tarball, dmg, msi, NSIS exe). Anyone can verify that a
downloaded file was built by this repo's release workflow at its tag:

```bash
gh attestation verify <downloaded-file> -R ursweiss/PicTrain
```

The attestations are also listed per workflow run in the repo's **Actions**
tab.

- **Keyless** — no signing key, certificate or secret exists: the workflow's
  GitHub OIDC identity buys a short-lived Sigstore signing certificate, and
  every signing event lands in the public Rekor transparency log
  (misissuance is publicly auditable).
- **What it proves** — "this exact artifact (digest-bound) was built by
  `release.yml` of `ursweiss/PicTrain` at this tag". Tampered or
  substituted assets fail verification.
- **What it does not prove** — that the code is safe (no malware scanning),
  and it is not OS trust: Gatekeeper/SmartScreen do not consult
  attestations, so the first-launch warnings above are unchanged. A full
  repo takeover would still produce valid attestations for malicious builds
  — provenance raises the bar, it does not eliminate the threat.
- **Independent of the updater** — the updater's minisign signing answers a
  different question for a different verifier (the app itself); the two
  mechanisms coexist (see above). The `.sig` files and `latest.json` are
  attested subjects too.
- **SBOM assets** — every release also carries two CycloneDX SBOMs
  (`pictrain-sbom-rust.json`, `pictrain-sbom-npm.json`; generated on the
  Linux job — platform-independent, one per release, PT-36) as attested
  subjects. When an advisory lands (Dependabot alert / RUSTSEC / GHSA),
  scan the SBOMs of the affected releases to answer "are we affected?"
  immediately (e.g. `grype sbom:<file>`, or manual component matching).

## Release verification

Checklists for the release step on each host OS. macOS and Windows artifacts
can only be built and verified on their own host; the Linux items were
verified on 2026-12-17 (KDE Plasma, CachyOS). CI release artifacts (see
*Cutting a release*) are a convenient source for these checks — e.g. the
deb/rpm installed in a container, the macOS/Windows bundles tested on their
own hosts.

### Linux

- [x] `npm run tauri build` produces the deb, rpm, AppImage and the pacman
      PKGBUILD.
- [x] deb/rpm/AppImage/pacman payloads carry the `MimeType=` desktop entry
      with `Exec=… %F` (verified by payload inspection).
- [ ] The payload `MimeType=` includes `image/heic` and `image/heif` (PT-23).
- [x] AppImage self-registration: launching once writes the user-level entry
      and icon, cleans legacy entries, updates `mimeinfo.cache`, and leaves
      the default application untouched (verified on KDE Plasma).
- [ ] Install the deb on Debian/Ubuntu and the rpm on Fedora (container or
      VM — CachyOS cannot install them natively); confirm
      `/usr/share/applications/PicTrain.desktop` and that "Open with" lists
      PicTrain without changing the default.
- [ ] Build the PKGBUILD with `makepkg` (Arch) and check the installed
      desktop entry.
- [ ] Every downloaded CI artifact passes
      `gh attestation verify <file> -R ursweiss/PicTrain` (PT-16).
- [ ] The SBOM assets (`pictrain-sbom-rust.json`, `pictrain-sbom-npm.json`)
      are present on the release and pass `gh attestation verify` (PT-36).

### macOS (on a Mac)

- [ ] `npm run tauri build` produces the `.app` and `.dmg`.
- [ ] `plutil -p PicTrain.app/Contents/Info.plist` shows
      `CFBundleDocumentTypes` + `LSItemContentTypes` for all nine registered MIME types.
- [ ] Finder → Open With lists PicTrain for a `.jpg`; opening a file loads it
      (cold start), and opening one while PicTrain is running loads it too
      (the `RunEvent::Opened` path).
- [ ] The default application is unchanged by install/open.
- [ ] Every downloaded CI artifact passes
      `gh attestation verify <file> -R ursweiss/PicTrain` (PT-16).

### Windows (on a Windows machine)

- [ ] `npm run tauri build` produces the `.msi` and the NSIS `.exe`.
- [ ] After installing: `reg query HKCR\.jpg` (or Explorer → Open with)
      lists PicTrain — the MSI advertises its `ProgId`/`Extension` entries,
      the NSIS installer writes `Software\Classes` via `APP_ASSOCIATE`.
      Settings → Default apps is **unchanged** by the install (UserChoice is
      user-protected — no installer can set it).
- [ ] `reg query HKCR\.heic` lists PicTrain (HEIC association, PT-23).
- [ ] Opening a `.jpg` with PicTrain passes the file as an argument and it
      loads (the argv path — same mechanism as Linux).
- [ ] Uninstalling removes the association entries (`APP_UNASSOCIATE` /
      WiX component removal).
- [ ] Known behavior: without the single-instance plugin, opening a second
      image while PicTrain runs spawns a second window. That is acceptable
      for a viewer; changing it would need the single-instance plugin (plan
      approval required per AGENTS.md).
- [ ] Every downloaded CI artifact passes
      `gh attestation verify <file> -R ursweiss/PicTrain` (PT-16).
