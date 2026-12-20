# PicTrain

A cross-platform image and slideshow viewer for **Linux**, **macOS** and
**Windows**. Performance-first and keyboard-driven — no editing, no bloat.

PicTrain opens folders of images and shows them large and clean: a landing
screen with drag & drop, a thumbnail strip, fit/zoom viewing, a slideshow
mode, and a small settings window. It is built on Rust + Tauri v2 with a
vanilla-JS frontend — no frameworks, no TypeScript.

> **Raw formats are not supported yet.** Files such as Canon `.cr2`, Nikon
> `.nef`, Sony `.arw` and Adobe `.dng` are **not** supported at this time —
> raw decoding is planned (via the `rawloader` crate) but has been postponed.
> See [Supported formats](#supported-formats).

> **macOS/Windows downloads are unsigned.** PicTrain's macOS and Windows
> builds are not code-signed — signing would require paid developer
> accounts/certificates (decision: PT-16). Gatekeeper and SmartScreen will
> warn on first launch. What to do and why:
> [First launch — unsigned builds](#first-launch--unsigned-builds). Every
> release artifact carries a Sigstore build-provenance attestation, though —
> `gh attestation verify <file>` confirms it was built by this repo's CI.

## Features

- **Landing screen** — Open files / Open folder buttons, drag & drop of
  files or folders, a fullscreen toggle, CLI arguments (launch PicTrain
  with a folder or files and it opens them directly).
- **Browsing** — natural-sorted image lists (`img2.jpg` < `img10.jpg`),
  wrap-around navigation (`→` on the last image goes to the first),
  thumbnail strip with lazy, disk-cached thumbnails that only render the
  visible range.
- **Viewing** — fit-to-window by default, zoom in / out / fit / 100% and a
  one-key toggle between fit and original, double-click to reset, fullscreen
  toggle (icon flips between enter/exit), counter + file name + current zoom
  in percent. Fit never upscales: an image smaller than the window is shown at
  100%, and the footer percent always matches what is rendered. Zooming out
  shrinks the image below fit; zooming in above fit loads the full-size image.
  Zoomed past fit, the image can be moved: it follows the pointer (or stays
  centered) when zooming — whichever you prefer in Settings → Viewer — and can
  be panned by drag (grab cursor) or with Ctrl/Shift+Arrow keys (small and
  large steps, configurable — arrows move the visible region toward that
  direction). Pan is always clamped so no image edge can appear inside the window
  when it overflows; slideshow mode always shows images fitted. Zoom is hard-capped
  at 1600% and, in addition, capped so the rendered image never crosses an 8192px
  per-axis layer boundary: WebKitGTK mis-paints image layers larger than that (the
  image comes out proportionally distorted), so very large images effectively cap
  below 1600% — the boundary keeps proportions correct at every zoom level.
- **Large images** — the original file is rendered directly in fit and zoom
  alike (no backend preview pipeline); WebKit decodes it per navigation.
- **Bounded cache** — the disk cache is capped by age and size (Settings → Cache,
  default 7 days / 256 MB), cleared automatically at startup and after saves; a
  Secure mode deletes everything on exit, and a Very secure mode keeps no cache at all.
  The current size is shown in Settings → Cache next to a Clear cache button.
- **Slideshow mode** — floating pill with play/pause, order (sequential /
  random, no immediate repeats), repeat (once / endless) and a transition
  menu (simple / fade / slide); adjustable interval and transition duration;
  hides the browsing chrome and shows the pill, which follows the same
  show/hide rules as the rest of the chrome (shows on mouse movement, hides
  after the idle timeout or when the pointer leaves the window). The fade
  and slide transitions animate the image swap in slideshow mode (a crossfade
  or a slide, over the configured duration); the transition time is excluded
  from the shown interval; browsing navigation stays an instant swap.
- **Keyboard-driven** — every command is bound to one or more keys, fully
  customizable in Settings → Shortcuts (multiple bindings per command,
  conflict detection).
- **Themes & accent** — light / dark / system theme (sun / moon /
  half-filled-circle quick-cycle button in the landing screen and viewer
  footer, plus the General tab), customizable highlight color.
- **Settings** — tabbed preferences window (General / Viewer / Slideshow /
  File & Folder / Cache / Shortcuts / About), persisted as JSON in the app data directory.
- **Window restore** — window size, position and fullscreen state are
  remembered between launches (best effort, restored before the window is
  shown). Note: on Wayland the window manager places the window, so the
  position is not restored — the size still is.
- **Unload images** — a home button in the viewer's top-right corner (and the
  `Ctrl+Backspace` — `Cmd+Backspace` on macOS — shortcut) throws away the current list and falls back to the
  landing page.
- **No browser context menu** — right-clicks are consumed app-wide (landing,
  viewer, settings) instead of opening the webview's default browser-style
  menu.

## Installation

### Prerequisites

- **Node.js** `^20.19.0` or `>=22.12.0` (Vite 8)
- **Rust** (stable, ≥ 1.77.2) with Cargo
- **Tauri CLI** `2.13.0` (pinned):
  ```bash
  cargo install tauri-cli --version 2.13.0 --locked
  ```
- Platform webview/build dependencies (GTK/WebKit on Linux, WebView2 on
  Windows, WKWebView on macOS) — see the
  [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/).

### Build and install

```bash
npm install
npm run tauri build
```

The build produces the installable bundles applicable to the host OS (see
`src-tauri/target/release/bundle/`):

- **Linux** — `.deb`, `.rpm`, `.AppImage` and a pacman `PKGBUILD` source
  package
- **macOS** — `.app` / `.dmg`
- **Windows** — `.msi` / `.exe` (NSIS installer)

Each artifact registers PicTrain for the supported image types
("Open with …"); details and the AppImage self-registration behavior are in
[docs/distribution.md](docs/distribution.md). PicTrain never sets itself as
the default application — that stays a user choice.

The raw release binary is at `src-tauri/target/release/pictrain`
(`pictrain.exe` on Windows).

### First launch — unsigned builds

PicTrain's macOS and Windows builds are **not code-signed** — removing the
warnings would require paid developer accounts/certificates, so shipping
unsigned is a deliberate trade-off (decision: PT-16, analyzed in
[docs/distribution.md](docs/distribution.md)). This is expected OS behavior —
not a corrupted download, and not a PicTrain bug — but a downloaded app
needs one extra step before it will start. Locally built apps
(`npm run tauri build`) are not affected: the quarantine flag only lands on
files downloaded from the internet.

**macOS** — recent macOS versions refuse to open the unsigned app and report:

> "PicTrain.app" is damaged and can't be opened. You should move it to the Trash.

(Older macOS versions instead say it "cannot be opened because the developer
cannot be verified".) The app is fine — Gatekeeper refuses unsigned software
from the internet. Remove the quarantine flag, then allow it once:

```bash
xattr -dr com.apple.quarantine /Applications/PicTrain.app
```

Then start PicTrain via right-click → **Open** (or: try to open it once, then
**System Settings → Privacy & Security → "Open Anyway"**). Field-verified on
Apple Silicon (M1); the same steps apply to Intel Macs.

**Windows** — SmartScreen shows "Windows protected your PC": click
**More info** → **Run anyway**.

Signing would remove these steps — it costs money, so it is not planned for
now (the PT-16 decision is documented in
[docs/distribution.md](docs/distribution.md)). App updates themselves are
signed independently with minisign (PT-5): **Settings → Updates** shows
available updates and installs them in place wherever the platform supports
it (AppImage, deb, rpm, Windows; macOS behind an explicit acknowledgment).
Every release artifact also carries a build-provenance attestation (Sigstore,
PT-16): `gh attestation verify <file> -R ursweiss/PicTrain` confirms the
download was built by this repo's CI.

### Run

```bash
npm run tauri dev    # dev mode — Vite dev server + hot reload
```

or launch the release binary directly. Passing a folder or image files as
arguments opens them immediately:

```bash
./src-tauri/target/release/pictrain /path/to/photos
./src-tauri/target/release/pictrain /path/to/photo.jpg /path/to/photo2.png
```

## Releases & CI

GitHub Actions builds PicTrain for all supported platforms:

- **Releases** — pushing a `vX.Y.Z` tag builds Linux (deb / rpm / AppImage /
  pacman source), macOS (Apple Silicon + Intel) and Windows (MSI / NSIS) and
  collects everything into a **draft** GitHub Release; a maintainer reviews
  the artifacts and publishes manually.
- **Dev builds** — Actions tab → *Dev build* → *Run workflow* builds the same
  matrix on demand (release or debug profile) and attaches the bundles as
  downloadable workflow artifacts — no release is created. A nightly schedule
  exists but is disabled.

All workflow actions are SHA-pinned and kept current by Dependabot. Cutting
a release (maintainers): the full procedure — version proposal, dependency
review, RC cycle, generated changelog, publish gates — lives in
[docs/release.md](docs/release.md). The mechanics are short: `npm run
release:version -- X.Y.Z`, `npm run release:changelog -- X.Y.Z`, commit,
tag, push — CI guards the tag and builds the draft release.

## Keyboard shortcuts

All defaults use normal-keyboard keys (not the NumPad). Every binding is
fully customizable in Settings → Shortcuts — including distinct NumPad keys,
shown with a `Num` prefix (e.g. `Num 1`):

| Action | Default binding |
| --- | --- |
| Previous image | `←`, `↑` |
| Next image | `→`, `↓` |
| First image | `Home` |
| Last image | `End` |
| Zoom in | `+`, `Ctrl+=` |
| Zoom out | `-`, `Ctrl+-` |
| Zoom fit | `0` |
| Zoom to 100% | `9` |
| Pan left / right / up / down (small step) | `Ctrl+←`, `Ctrl+→`, `Ctrl+↑`, `Ctrl+↓` |
| Pan left / right / up / down (large step) | `Shift+←`, `Shift+→`, `Shift+↑`, `Shift+↓` |
| Toggle fullscreen | `F`, `Ctrl+F` |
| Toggle slideshow | `S`, `Ctrl+S`, `Space` |
| Toggle thumbnails | `T`, `Ctrl+T` |
| Open / import files | `Ctrl+O` |
| Open / import folder | `Ctrl+Shift+O` |
| Settings | `Ctrl+,` |
| Unload images | `Ctrl+Backspace` |
| Quit | `Ctrl+Q` |

The table shows the Linux/Windows defaults (`Ctrl`). On macOS the defaults use
`Cmd` instead — and Cmd and Ctrl are distinct, bindable keys there.
Full details (binding format, caveats, slideshow-mode behavior):
[docs/shortcuts.md](docs/shortcuts.md).

## Supported formats

Images decoded via the [`image`](https://crates.io/crates/image) crate:

- JPEG (`.jpg`, `.jpeg`)
- PNG (`.png`)
- TIFF (`.tif`, `.tiff`)
- GIF (`.gif`)
- WebP (`.webp`)
- BMP (`.bmp`)
- ICO (`.ico`)

HEIC/HEIF photos (`.heic`, `.heif`, `.hif` — e.g. from iPhones) are decoded
via the pure-Rust [`heifer`](https://crates.io/crates/heifer) crate. No
webview can render HEIC, so the backend transcodes each photo to a JPEG
viewing copy on first display (about a third of a second for a 12 MP photo,
cached afterwards) and thumbnails use the photo's embedded preview when
available. See [docs/distribution.md](docs/distribution.md) for the HEVC
patent note.

**Raw formats (Canon `.cr2`, Nikon `.nef`, Sony `.arw`, Adobe `.dng`) are NOT
supported yet** — raw decoding is planned but postponed (see below).
Unsupported files are skipped with a warning.

## Settings overview

Settings are persisted to `<app data dir>/pictrain/settings.json`
(`~/.local/share/pictrain/` on Linux, `~/Library/Application Support/pictrain/`
on macOS, `%APPDATA%\pictrain\` on Windows). See
[docs/settings.md](docs/settings.md) for the full reference.

| Group | Options |
| --- | --- |
| General | theme (system / light / dark), highlight color, restore window size & position |
| Viewer | mouse wheel function (next/previous or zoom) + hold-to-switch modifier (Ctrl default, Shift / Alt — switch to the other mode while held), zoom anchor (pointer / center), pan step sizes, hold-navigation behavior (show every image or jump ahead), overlay hide delay + hold-while-hovered |
| Slideshow | interval (seconds, min 0.5), transition (simple / fade / slide) + transition duration (0.1–5 s), order (sequential / random), repeat (once / endless) |
| File & Folder | expand a single image to its folder (never / always / always-recursive / ask — folder scans follow the mode), replace list on drop (or append) |
| Cache | behavior (fast / secure / very secure) + per-folder age & size limits, clear cache |
| Shortcuts | per-command bindings (multiple keys per command, customizable) |

## Development

```bash
npm install            # install dependencies
npm run dev            # Vite dev server (:1420)
npm run tauri dev      # run the app (dev mode, hot reload)
npm run test:fast      # frontend + backend unit tests (~3s)
npm run test:e2e       # embedded-WebDriver E2E (hidden window, ~5 min)
npm run check:clean    # clippy -D warnings + vite build warning scan
```

See [docs/testing.md](docs/testing.md) for the full test matrix and
[AGENTS.md](AGENTS.md) for conventions, architecture and quality gates.

## Project layout

```
src/          frontend (Vanilla JS + Vite, no framework)
src-tauri/    backend (Rust + Tauri v2)
docs/         architecture, settings, shortcuts, testing, performance
tests/e2e/    embedded-WebDriver E2E specs + fixture generator
```

See [docs/architecture.md](docs/architecture.md) for the frontend/backend
split and state flow.

## License

PicTrain is released under the **Apache License, Version 2.0** (SPDX:
`Apache-2.0`) — see [LICENSE](LICENSE) for the official, unmodified text.
You may use, modify and distribute it under its terms, including its
express patent grant. Contributions you submit are licensed under the
same terms (see [CONTRIBUTING.md](CONTRIBUTING.md)).
