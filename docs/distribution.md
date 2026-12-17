# Distribution & file-type registration

What PicTrain ships per OS, how each artifact is built, and how each one makes
PicTrain selectable for image files ("Open with …").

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
extension map, case-insensitive):

| Format | Extensions | MIME type |
|---|---|---|
| JPEG | `jpg`, `jpeg`, `jfif` | `image/jpeg` |
| PNG | `png`, `apng` | `image/png` |
| TIFF | `tif`, `tiff` | `image/tiff` |
| GIF | `gif` | `image/gif` |
| WebP | `webp` | `image/webp` |
| BMP | `bmp` | `image/bmp` |
| ICO | `ico` | `image/vnd.microsoft.icon` |

Formats PicTrain does *not* decode (HEIC/HEIF, AVIF, SVG, …) are deliberately
not registered — registration must never advertise files the app cannot open.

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

## Release verification

Checklists for the release step on each host OS. macOS and Windows artifacts
can only be built and verified on their own host; the Linux items were
verified on 2026-12-17 (KDE Plasma, CachyOS).

### Linux

- [x] `npm run tauri build` produces the deb, rpm, AppImage and the pacman
      PKGBUILD.
- [x] deb/rpm/AppImage/pacman payloads carry the `MimeType=` desktop entry
      with `Exec=… %F` (verified by payload inspection).
- [x] AppImage self-registration: launching once writes the user-level entry
      and icon, cleans legacy entries, updates `mimeinfo.cache`, and leaves
      the default application untouched (verified on KDE Plasma).
- [ ] Install the deb on Debian/Ubuntu and the rpm on Fedora (container or
      VM — CachyOS cannot install them natively); confirm
      `/usr/share/applications/PicTrain.desktop` and that "Open with" lists
      PicTrain without changing the default.
- [ ] Build the PKGBUILD with `makepkg` (Arch) and check the installed
      desktop entry.

### macOS (on a Mac)

- [ ] `npm run tauri build` produces the `.app` and `.dmg`.
- [ ] `plutil -p PicTrain.app/Contents/Info.plist` shows
      `CFBundleDocumentTypes` + `LSItemContentTypes` for all seven formats.
- [ ] Finder → Open With lists PicTrain for a `.jpg`; opening a file loads it
      (cold start), and opening one while PicTrain is running loads it too
      (the `RunEvent::Opened` path).
- [ ] The default application is unchanged by install/open.

### Windows (on a Windows machine)

- [ ] `npm run tauri build` produces the `.msi` and the NSIS `.exe`.
- [ ] After installing: `reg query HKCR\.jpg` (or Explorer → Open with)
      lists PicTrain — the MSI advertises its `ProgId`/`Extension` entries,
      the NSIS installer writes `Software\Classes` via `APP_ASSOCIATE`.
      Settings → Default apps is **unchanged** by the install (UserChoice is
      user-protected — no installer can set it).
- [ ] Opening a `.jpg` with PicTrain passes the file as an argument and it
      loads (the argv path — same mechanism as Linux).
- [ ] Uninstalling removes the association entries (`APP_UNASSOCIATE` /
      WiX component removal).
- [ ] Known behavior: without the single-instance plugin, opening a second
      image while PicTrain runs spawns a second window. That is acceptable
      for a viewer; changing it would need the single-instance plugin (plan
      approval required per AGENTS.md).
