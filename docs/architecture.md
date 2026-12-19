# Architecture

PicTrain is a Tauri v2 application: a thin **Rust backend** (image scanning,
thumbnail generation, settings persistence) and a **vanilla-JS
frontend** (rendering, keyboard, slideshow, thumbnail strip). No frameworks,
no TypeScript.

## Frontend/backend split

```
src/ (frontend, Vanilla JS)          src-tauri/ (backend, Rust)
────────────────────────────         ────────────────────────────────
main.js          bootstrap + wiring   lib.rs         app entry, CLI args,
                  (theme, drag & drop,                  command surface + startup sweep /
                   keyboard, CLI)                       exit clear on close
state.js         pure list/index       image_list.rs  folder scan, natural sort +
                  state (wrap-around)                  single-image expansion (pure)
settings.js      defaults + merge      settings.rs    settings model + JSON
                  + theme application                  persistence (pure)
shortcuts.js     keybinding engine     slideshow.rs   slideshow rules (pure,
                  (pure)                                not wired to a command)
slideshow.js     slideshow engine     thumb_worker.rs   bounded generation pool + LRU
                  (interval/order/        thumbnails.rs   gen + atomic disk
                  repeat/timer)             cache (pure)
viewer.js        image load (full-size) cache_policy.rs   cache sweeps/clearing
                  fullscreen, arrows     + stats (pure) — shared by the commands
thumbnails.js    lazy visible-range     and the startup sweep in lib.rs
                  strip (debounced)
components/      DOM components:       window_state.rs  window state save/load
  landing.js       landing screen                       (pure)
  overlay.js      activity bar + chrome commands/       thin #[tauri::command]
  settings-modal.js  tabbed settings (General /            wrappers over the pure
                     Slideshow / File & Folder / Cache       logic — async, cache cleanup via
                     / Shortcuts)                        spawn_blocking; thumbnails via the pool
  slideshow-pill.js  floating pill     style.css       themes, chrome, layout
  expand-dialog.js  PT-14 ask dialog   power.rs         slideshow sleep/lock/screensaver
                    ("open all images?")                inhibition while playing (PT-33):
                                                         pure state machine + per-platform
                                                         D-Bus / Win32 / IOKit impls
```

**Pure logic stays free of Tauri/I/O** so it can be unit-tested without a
webview: `state.js`, `settings.js`, `shortcuts.js`, `slideshow.js` (frontend);
`image_list.rs`, `settings.rs`, `slideshow.rs`, `thumbnails.rs`,
`thumb_worker.rs`, `cache_policy.rs`, `heic.rs`, `full_images.rs`,
`window_state.rs` (backend). DOM/Tauri-touching code lives in
`main.js` and the `components/` modules (frontend) and in `commands/` (backend).
`power.rs` (PT-33) follows the same split: its hold/release state machine is
pure and unit-tested; the platform layer (D-Bus / Win32 / IOKit) is thin
cfg-gated I/O behind it.

## State flow

The frontend holds the single source of truth in `state.js` — a plain object
`{ items: [{ path, name }], index, slideshow }`. `main.js` is the only module
that mutates it; the viewer, strip and pill are driven by `renderCurrent()`.

```
user action (key, arrow, click, wheel, drop)
      │
      ▼
main.js ──► state.js (next/prev/goTo/setList/appendToList/setSlideshow)
      │
      ▼
renderCurrent()
      ├── viewer.setItem(item, { index, total, direction })   ← full-size image (HEIC: transcoded copy, PT-23)
      │     (slideshow mode only: "fade"/"slide" animate the swap on the img load event)
      ├── viewer.setSlideshow(state.slideshow)
      ├── overlay.setSlideshow(state.slideshow)    (chrome visibility)
      ├── pill.setState({ playing, order, repeat, transition })
      └── strip.setActive(state.index)             (lazy visible-range window)
```

Navigation wraps around at both ends (`state.js`: `nextIndex` / `prevIndex`).
Unloading the images (`Ctrl/Cmd+Backspace` or the home button) clears the list
(`createState([])`), stops the slideshow engine via `destroyViewer()` and
renders the landing page — the same path as the initial launch.
Appending a drop (or "Open" with append enabled) keeps the current index
when possible; replacing the list resets to the first image.

The slideshow pill (`components/slideshow-pill.js`) is the only chrome in
slideshow mode: play/pause, order, repeat and an upward-opening transition
menu (simple / fade / slide — a real `menu`, keyboard-navigable, click-outside
closes). The menu keeps the pill visible via the `pill-menu-open` class while
it is open.

The slideshow engine (`src/slideshow.js`) is a pure state machine — idle /
playing / paused / stopped — that reschedules its timer on every tick and on
every settings change. The backend `slideshow.rs` holds the same pure rules
(interval clamping, sequential/random ordering, once/endless repeat) for the
Rust side; the frontend owns the actual timer and playback. The image-swap
animation (`fade` / `slide`) is owned by the viewer (`viewer.js`): in
slideshow mode, an item change moves the old image element out of the wrapper
— it becomes the hold (`.viewer-image-exit`), still on screen while the new
image loads (PT-26: navigation never blanks the stage) — snaps the new image
to the entry side (no transition), and reveals it on the img load event: the
new image fades/slides in while the held image fades/slides out over the
configured duration. `simple` keeps the plain instant switch (the hold is
still used — it is removed the moment the new image loads). The engine
(`slideshow.js`) excludes the transition duration from the shown interval:
the next tick fires `interval + transitionMs` after the previous one (the
first tick fires after `interval`).

## Settings persistence

Settings live as JSON in the app data directory:
`<data_dir>/pictrain/settings.json` (Linux `~/.local/share/pictrain/`,
macOS `~/Library/Application Support/pictrain/`, Windows `%APPDATA%\pictrain\`).

- Backend: `settings.rs` — `load_settings(path)` merges a (possibly partial or
  corrupt) file with the defaults; unknown enum values fall back to catch-all
  variants. `save_settings(path, &settings)` writes pretty-printed JSON.
- Frontend: `settings.js` — `mergeSettings()` validates every field
  (hex color, enums, positive interval, boolean flags) and merges over
  `DEFAULT_SETTINGS`; `loadSettings()` / `saveSettings()` go through the
  `get_settings` / `save_settings` commands. Unknown keys are dropped by the
  backend model (forward compatibility is handled by the frontend's merge).
- Theme/highlight are applied by `applyTheme()` in `settings.js`: sets
  `data-theme` on `<html>` (`light` / `dark` / `system`, resolving system via
  `prefers-color-scheme`) and the `--highlight` CSS variable.

Window size, position and fullscreen state are stored separately at
`<data_dir>/pictrain/window.json` (`window_state.rs`). They are saved by
the backend on close (`on_window_event` → `CloseRequested`) and restored
before the window is shown: the window is created hidden (`create: false`
in `tauri.conf.json`), restored, and only then shown. Fullscreen state is
restored as fullscreen only — the OS manages the size and position in
fullscreen mode. The restore is best effort and skipped when
`restoreWindowSizePosition` is off. Note: on Wayland the window manager
places the window, so the position restore is a no-op there — the size
still is (the saved position is `(0, 0)` on Wayland).

The window is frameless (`decorations: false` in `tauri.conf.json`) and the
app draws its own title bar — a persistent chrome row rendered by
`src/components/titlebar.js` (app icon + name on the left; minimize,
maximize-restore and close buttons on the right) — so the window looks and
behaves identically in every build (AppImage, deb, macOS, Windows). The bar
lives outside `#app` (which landing/viewer replace on every screen switch), is
hidden in fullscreen and drops the rounded corners like the native frame it
replaces. `#shell` (see `index.html`) wraps the title bar and `#app`, gets a
12px border-radius in window mode (the body is transparent) and goes fullbleed
in fullscreen. The bar drags the window on mousedown, toggles maximize on
double-click and calls minimize/close via the window API (the same close path as the
quit shortcut). Fullscreen state is synced at toggle time and on bootstrap, so
a restored-fullscreen window hides the bar immediately — there is no JS event for
fullscreen changes, so OS-initiated switches are reflected on the next app-side
sync (the same limitation as the existing fullscreen buttons).

The landing screen hero is the app-icon composition (tilted photo sliding along a rail) at larger scale, rendered in
two monochrome theme variants — `src/assets/icons/landing-hero-dark.svg` and
`landing-hero-light.svg` — both imported directly into
`src/components/landing.js` (not registered in `icons.js`, like the app icon)
because they are fixed art, not currentColor UI icons. Each variant is drawn in exactly two shades of grey: structural
elements (photo frame, rail + sleepers, motion dashes) in a mid-grey that contrasts the theme background, and the photo
silhouette (mountains + sun) knocked out to exactly match that same background color — no rounded square tile, no honey
fill: only the white part of the original icon. Both variants are always rendered; CSS shows exactly one per theme
(dark shown by default, `html[data-theme="light"]` swaps it — the same light/dark resolution as the theme variables).
Size lives in `style.css`, never in the SVG files; no drop shadow (flat).

## IPC surface

All commands return `Result<_, String>` and are thin wrappers over the pure
modules. Cache cleanup and HEIC transcodes (PT-23) run their blocking work via `tauri::async_runtime::spawn_blocking`, and thumbnail generation queues onto a bounded worker pool (~half the logical CPUs, capped at 4) — the main thread is never blocked:

| Command | Payload | Heavy work |
| --- | --- | --- |
| `open_images` | `{ paths }` → `Vec<{ path, name }>` | folder scan + natural sort |
| `scan_folder` | `{ path }` → `Vec<{ path, name }>` | folder scan + natural sort |
| `expand_single_image` | `{ path, recursive }` → `{ items, index, folderName }` | single-image folder expansion (scan + natural sort) — PT-14 |
| `get_startup_paths` | `[]` → `string[]` | — |
| `get_settings` / `save_settings` | `{ settings }` | — |
| `ensure_thumbnail` | `{ path }` → `{ path } \| { dataUri }` | decode + resize in the worker pool (+ disk write) |
| `ensure_transcoded_image` | `{ path }` → `{ path } \| { dataUri }` | HEIC → JPEG viewing copy via heifer (`spawn_blocking`) + atomic cache write (PT-23) |
| `get_cache_info` | — → per-folder bytes + files | folder scan (cheap) |
| `clear_cache` / `cleanup_cache` | optional `{ keepSources }` → bytes/files removed | file delete + folder scan |
| `set_slideshow_inhibit` | `{ active }` → — | holds/releases the OS sleep/lock/screensaver inhibition while the slideshow plays — Linux D-Bus (ScreenSaver + login1), Windows `SetThreadExecutionState`, macOS IOKit assertions (PT-33) |

The frontend calls these through `@tauri-apps/api`'s `invoke`, wrapped in
`try/catch` with a user-visible fallback (`showError()` in `main.js`).

### Thumbnails

Thumbnails are generated and cached on disk in the app cache directory
(`<cache_dir>/pictrain/thumbnails/`), keyed by the source path hash +
modification time. The cache is bounded by age/size limits (see `cachePolicy` in [settings.md](settings.md)) — applied at startup and after every settings save, with files for images on screen kept. In `neverCache` mode nothing is written (thumbnails are returned as in-memory data URIs); in `onExit` mode the cache is additionally wiped on window close.

- **Generation** (`thumbnails.rs` + `thumb_worker.rs`): the command is async and queues onto a bounded worker pool (~half the available logical CPUs, never below one and capped at 4; `PICTRAIN_THUMB_WORKERS` overrides) — jobs carry an epoch, and stale (superseded) epochs are dropped with error replies at pop time, before any decode happens. The worker reads memory-first (bounded LRU, ~1024 entries) — a hit returns an in-memory data URI; a disk hit returns the cached path; a cold miss decodes + resizes (≤160px height, never upscaled) → LRU insert → atomic disk write (temp + rename, disk modes only). Writes are small (~5–10 KB) and happen on the pool threads, so generation never blocks the UI. HEIC-family sources (PT-23) decode through `heic.rs` (heifer): the file's embedded `thmb` preview item is preferred (~3 ms, no HEVC decode) with the full primary image as fallback — the cached JPEG entries are identical to any other thumbnail.
- **The strip** (`thumbnails.js`): renders the visible window + margin immediately; fires requests only for cold items after a ~400 ms settle debounce (visible-first ordering), never per frame. Once the visible batch resolves a persistent fill chain keeps filling everything cold — bounded chunks (`FILL_CHUNK = 24`, nearest-first) re-fired as each resolves — until nothing cold remains; window changes never abort it (stale in-flight fill jobs are dropped cheaply at the backend and re-requested fresh later). Failed items are skipped for the session; cached URLs are bounded (1024 entries, oldest evicted first). Cached thumbs paint instantly at rebuild time — no request, no wait. The same continuous fill applies to `neverCache` mode — memory stays bounded by the frontend cache (1024 entries) and the worker's LRU (1024 entries), never by list size. The active thumbnail stays **centered** in the viewport (PT-18): the target scroll position is absolute (item center − half the viewport) and clamped to the track ends, so the first/last image sits flush at the edge and no whitespace is ever exposed while the list overflows; it re-centers on navigation and on window resize.
- **The viewer** renders the original image directly (fit and zoom alike) — there is no backend preview pipeline; every navigation pays a WebKit full-size decode (~60 ms release, accepted trade). **HEIC exception (PT-23):** no webview renders HEIC, so HEIC-family items display a backend-transcoded JPEG viewing copy instead — `main.js`'s URL resolver asks `ensure_transcoded_image` for the cache path (first view pays decode + JPEG encode, ~0.3 s for 12 MP; repeats are cache hits). The viewer's `toUrl` hook accepts a Promise (generation-guarded); a null/rejected resolution surfaces through `onError`.
- **Navigation never blanks the stage (PT-26):** the outgoing image element is moved out of the wrapper and kept visible — the *hold* — until the incoming image is loaded **and paint-ready**: the reveal is decode-gated (`img.decode()`), because the load event can fire before WebKit has the bitmap rendered — revealing the wrapper and dropping the hold in that moment would expose an unpainted (black) frame. The element itself is reused (already loaded — no refetch); a fresh element takes the wrapper slot, and a prefetched copy is promoted directly. A superseded view skips the stale reveal (generation-guarded), and a `DECODE_FALLBACK_MS` safety valve reveals anyway if decode never resolves — the stage can never wedge. Zoom/pan are frozen while a swap replaces a displayed image, and a failed load keeps whatever is on screen (the error is surfaced, navigation stays usable). A single loading spinner (`.viewer-loading`) appears only when a load exceeds `SPINNER_DELAY_MS` (400 ms) — blink-fast swaps never show it — and every terminal path (settle, failure, unload, supersede, destroy) clears it.
- **Held-key navigation (PT-26):** a held arrow key repeats at the OS rate (~30/s) — far faster than images load. The `holdNavigation` setting decides the behavior: `"load"` (default) drops repeat-driven navigation while a swap is in flight (`viewer.isBusy()` — which covers the load, the decode-gated reveal and the settle), so navigation advances at the load rate — every image loads and displays, nothing is skipped, and the stage never freezes on a stale image; `"skip"` navigates on repeats regardless and shows the chrome during the hold (`overlay.show()` per repeat — the idle countdown never expires) hiding it instantly on keyup. Discrete taps are never gated in either mode — every deliberate press is one image, immediately. Repeat-driven navigation is additionally tamed by a **rate window** and a short **defer** (mode-specific — `load`: 25/30 ms, `skip`: 120/70 ms, the validated feel). Measured on the real webview, the image pipeline is cheap (a 3 MP image: ~1 ms fetch + ~10 ms decode, warm), so the throttle was the dominant per-advance cost in `load` mode and is tuned to it: the one-deferred-repeat guard owns the input-queue burst collapse (only one deferred repeat is pending at a time), the small window only paces defers between accepted navigations, and the defer catches the keyup queued right behind a backlog — a keyup arriving right behind the backlog (the user released while the main thread was busy, and repeats pile up in the input queue ahead of the keyup) cancels the deferred navigation: the release wins and nothing advances after it (extreme multi-second stalls can still leak at most one advance — bounded and rare).
- **Neighbor prefetch (PT-26):** after each settled image, `main.js` hands the viewer prefetch paths (wrap-around, like the state module) — **direction-aware**: the callback receives the last navigation direction, so while a direction is being held the viewer looks **2 ahead** in it (the next target is fully warm before it is needed); otherwise it takes the immediate ±1. The paths are resolved through the same `toUrl` hook (warming the HEIC transcode cache) and loaded into a bounded pool (2 entries, oldest evicted first) of offscreen elements — the asset protocol is not webview-cacheable, so the pool is what makes navigating to a neighbor instant (element promotion, no fetch wait; in-flight prefetches are adopted, never fetched twice). Pool elements get their **decode warm-up** fired at load time (`img.decode()`, fire-and-forget) — the decode overlaps the current image's display time, so a promotion finds the bitmap ready and the decode-gated reveal resolves instantly instead of paying the full decode at promotion. Memory: the decoded bitmap is held for pooled elements — bounded by the pool cap, freed on eviction and destroy. Prefetch runs only when the viewer has settled — a fast fling never triggers a per-skipped-image transcode.
- **Machine & OS independence (PT-26):** none of the PT-26 constants are calibrated to a machine's throughput — they are structural pacing values (input-burst span, keyup drain lag, a decode fallback timeout), and they behave identically on every machine and OS. What varies across machines is the image pipeline (fetch + decode time); the design absorbs that: on slow machines the busy gate and the decode-gated reveal dominate the cadence (the throttle adds its fixed ~55 ms on top), on fast machines the throttle caps the input-side rate. OS key-repeat rates (Linux/macOS/Windows, user-configurable) are absorbed the same way — the throttle paces independently of the input rate. Both `img.decode()` uses (the gated reveal and the pool warm-up) are feature-guarded: an engine without `decode()` falls back to on-demand decode / immediate reveal — the optimizations disappear, the guarantees do not. The one best-effort guarantee, on *any* machine: zero-advances-after-release under extreme multi-second main-thread stalls can still leak at most ~1–2 advances — a fundamental input-queue limitation (the keyup is queued behind the backlog repeats, so the app cannot know the release happened first), bounded by the rate window, the busy gate and the one-deferred-repeat guard.
- The stale `previews/` folder left by older versions is removed once at startup (best effort).

**Zoom & pan (viewer):** zoom operations are anchored on the pointer when it is
inside the window (falling back to stage center) or always on the stage center,
per the `zoomAnchor` setting — every zoom path (wheel, buttons, keyboard, toggle)
routes through one anchor-aware code path. The rendered image lives in a wrapper
element that carries explicit size + translate (centered plus the pan offset); the
slideshow enter/exit transforms stay on the img, so panning never fights the
transition. Pan is clamped (`clampPan`) so no image edge can appear inside the
window when it overflows; drag-to-move uses pointer capture with a grab cursor,
and Ctrl/Shift+Arrow keys move the image in configurable small and large steps.
Slideshow mode forces fit + centered pan, so zoom/pan are inert there. The zoom
bound is image-aware (`maxRenderedScale` / `maxZoomFor`): the rendered scale is
capped at 1600% (`MAX_ZOOM_PERCENT`) and, in addition, by an 8192-device-pixel
per-axis layer boundary (`MAX_RENDERED_LAYER_PX`, dpr-aware) — WebKitGTK
mis-paints image layers larger than that (proportional distortion, PT-12), so
every zoom path clamps against the cap and `render` re-clamps when the window
or the display scale changes.

The asset protocol (`convertFileSrc`) is used for all image rendering — the
frontend never reads files directly.

## Native pointer-leave (Linux)

On Linux, the backend connects to the main window's GTK
`leave-notify-event` / `enter-notify-event` signals and emits
`pointer-left-window` / `pointer-entered-window` events. The frontend listens
for these to hide the chrome instantly when the pointer leaves the window
(the DOM cannot reliably detect this). On other platforms the frontend falls
back to DOM-level events.

## Slideshow sleep inhibition (PT-33)

While the slideshow engine is **playing**, `main.js` calls
`set_slideshow_inhibit(true)`; on pause, stop, end-of-list, list change and
window close it calls `set_slideshow_inhibit(false)`. The command is
idempotent (a live hold stays, a release without a hold is a no-op), so the
frontend needs no state tracking. The hold (`src-tauri/src/power.rs`) is
platform-specific and best effort — a failure is logged and never blocks the
slideshow:

- **Linux** — `org.freedesktop.ScreenSaver.Inhibit` (session bus; blocks
  screensaver/auto-lock; the cookie dies with the bus connection) **and**
  `org.freedesktop.login1.Manager.Inhibit("sleep:idle", …, "block")` (system
  bus; blocks suspend/hibernate; the returned fd releases on close — the
  kernel closes it if the process dies). Each mechanism is acquired
  independently; partial success is a success.
- **Windows** — `SetThreadExecutionState(ES_CONTINUOUS |
  ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)` on a dedicated thread (the state
  is per-thread); the thread clears it when the hold is dropped, and thread
  death clears it automatically.
- **macOS** — `PreventUserIdleDisplaySleep` + `PreventUserIdleSystemSleep`
  IOKit assertions; `powerd` releases them on process exit.

All three release automatically on process exit; the explicit release on
window close covers the macOS case where the app outlives the window.
Deliberate gaps: user-initiated sleep (lid/power button) is never prevented
(every platform respects that by design), and on Windows a *configured*
screensaver may still execute while the display stays on.

## Security posture

- The frontend never writes files; persistence goes through the backend.
- The asset protocol scope is granted at runtime only for the opened paths
  (`open_images` / `scan_folder` / `expand_single_image`) and the cache
  directories (thumbnails + full-size HEIC transcodes, PT-23).
- Capabilities (`src-tauri/capabilities/default.json`) are minimal: window
  operations, dialog open, default Tauri permissions. No `fs` read permission
  — images are rendered via the asset protocol, not the fs plugin.
