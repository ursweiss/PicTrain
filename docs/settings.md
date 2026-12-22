# Settings reference

Settings live as pretty-printed JSON at
`<app data dir>/pictrain/settings.json`:

- Linux: `~/.local/share/pictrain/settings.json`
- macOS: `~/Library/Application Support/pictrain/settings.json`
- Windows: `%APPDATA%\pictrain\settings.json`

The backend (`src-tauri/src/settings.rs`) loads and saves the file. The
frontend (`src/settings.js`) validates and merges it over the defaults on
every load — unknown or invalid values fall back to the defaults. The
settings modal (General / Viewer / Slideshow / File & Folder / Cache / Shortcuts / Updates / About tabs) edits
all of these. The General tab exposes the theme (System / Light / Dark); the
landing screen and the viewer footer also carry a quick-cycle button that
moves through the three themes and persists the choice immediately.

## Top-level fields

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `theme` | string | `"system"` | `"light"`, `"dark"`, `"system"` | Stored and applied at startup; see note below |
| `highlightColor` | string | `"#d97706"` | `#rrggbb` (hex) | Sets the `--highlight` CSS variable |
| `mouseWheelFunction` | string | `"next-previous"` | `"next-previous"`, `"zoom"` | What the mouse wheel does while viewing |
| `mouseWheelModifier` | string | `"ctrl"` | `"ctrl"`, `"shift"`, `"alt"` | Modifier key held to temporarily switch the wheel function to its opposite (see below) |
| `zoomAnchor` | string | `"mouse"` | `"mouse"`, `"center"` | Where zoom operations are anchored (see below) |
| `holdNavigation` | string | `"load"` | `"load"`, `"skip"` | What happens when a navigation key is held (PT-26): `"load"` drops key repeats while an image is loading — navigation advances at the load rate and no image is skipped; `"skip"` navigates on every repeat (the legacy behavior — images are skipped until the key is released; the chrome shows during the hold and hides on release) |
| `panStepSmall` | number (px, whole pixels) | `250` | integer 10–2000; invalid values fall back to the default; must be smaller than `panStepLarge` | Small keyboard-pan step (Ctrl+Arrows) |
| `panStepLarge` | number (px, whole pixels) | `500` | integer 10–2000; invalid values fall back to the default; must be larger than `panStepSmall` | Large keyboard-pan step (Shift+Arrows) |
| `restoreWindowSizePosition` | boolean | `true` | — | Save/restore window size, position & fullscreen state |
| `hideOverlayAfterSeconds` | number (seconds) | `2` | integer, `0`–`300`; `0` = never hide | How long the overlay chrome stays visible after the last pointer move (see below) |
| `holdOverlayWhileHovered` | boolean | `true` | — | Hold the overlay visible while hovering an overlay element (see below) |
| `slideshow` | object | see below | — | Slideshow defaults |
| `folderHandling` | object | see below | — | Folder handling defaults |
| `cachePolicy` | object | see below | — | Cache cleanup policy (mode + per-folder age/size limits) |
| `shortcuts` | object | `{}` | — | Command id → list of bindings (see below) |
| `updateCheckInterval` | string | `"weekly"` | `"off"`, `"daily"`, `"weekly"` | How often the app checks for updates automatically (PT-5, see Updates below); the manual check always works |
| `updateChannel` | string | `"stable"` | `"stable"`, `"preRelease"` | Which release channel update checks run on (PT-54): `"stable"` = final releases only; `"preRelease"` = also release candidates (see Updates below) |
| `lastUpdateCheckAt` | number (epoch ms) or null | `null` | positive integer, or null = never | When the last successful update check ran — written by the update service, shown in the Updates tab |
| `macosUpdatesAcknowledged` | boolean | `false` | — | One-time acknowledgment of the macOS update warning (unsigned builds); macOS updates stay gated until `true` (PT-5) |

### `theme`

`"light"` / `"dark"` are applied directly; `"system"` resolves the live OS
preference via `prefers-color-scheme` and follows it as it changes.

The theme is changeable from three places: the **General tab** in the
settings modal (explicit System / Light / Dark selection, applied on
Apply/OK), and the **quick-cycle button** (sun / moon / half-filled-circle icons) in the top-right corner
of the landing screen and in the viewer footer, which moves through
system → light → dark → system and persists the choice immediately.

### `highlightColor`

Hex color (`#rrggbb`) applied as the `--highlight` CSS variable — buttons,
active thumbnails, focus rings, the slideshow pill accent, etc. The visual
system that consumes it (tokens, contrast notes) is documented in
[style-guide.md](style-guide.md) (§2.2).

### `mouseWheelFunction`

- `"next-previous"` (default): wheel steps through the previous/next image —
  one image per wheel click (a fast flick of three clicks moves three images).
  Each event fires one step regardless of the delta scale, so fast flicks,
  slow clicks, trackpads and line-mode wheels all behave the same way. Events
  arriving within 30 ms of the previous step are treated as a single click
  (browser-split notches) and collapse into one step.
- `"zoom"`: wheel zooms in/out (throttled, 90 ms between steps).

### `mouseWheelModifier`

The modifier key held while scrolling to **temporarily switch the wheel function to its opposite** — e.g. when
the wheel is set to next/previous image, holding Ctrl scrolls through the images as usual but zooms in and out instead
while held; when set to zoom, holding Ctrl steps through the images. The behavior ends as soon as the key is
released (it does not toggle), and uses no extra state — the held modifier is read directly off each wheel event.

The values are literal modifier keys (PT-38):

- `"ctrl"`: the Ctrl key — the default on Linux/Windows.
- `"meta"`: the Cmd key — offered in the settings UI on macOS only, and the
  default there; elsewhere it is reachable only via a settings file copied
  from a Mac.
- `"shift"` / `"alt"`: the physical Shift/Alt key.

macOS offers **Cmd and Ctrl as distinct options** — pick the one you want to
hold. Earlier versions folded both into a single "primary modifier" (`"ctrl"`
matched Ctrl and Cmd); that fold is gone: a stored `"ctrl"` now means the
literal Ctrl key on every OS.

The configured function, its throttle constants and behavior are otherwise unchanged — the switch only changes which
of the two functions runs while the modifier is held. The setting is validated on load (unknown values fall back to
`"ctrl"`; a missing value falls back to the platform default — `"meta"` on macOS, `"ctrl"` elsewhere). Note the wheel is only wired in the image viewer (the stage) — landing screen is unaffected.

### `zoomAnchor`

- `"mouse"` (default): zooming — wheel, +/− buttons, keyboard and the fit↔original
  toggle — keeps the content point under the pointer fixed on screen. If the
  pointer is outside the window (or has never entered it), the zoom falls back to
  anchoring on the center of the stage. The pointer position is clamped to the
  stage, so hovering over chrome (arrows/footer) still zooms toward a sensible
  edge point.
- `"center"`: zooming is always anchored on the center of the stage (the window).

Zooming never moves the image past the edge constraint: if the rendered image is
larger than the window in a dimension, panning (and zooming) stays clamped so no
image edge can appear inside the window.

### `panStepSmall` / `panStepLarge`

The keyboard-pan step sizes in whole pixels, used by the pan commands (Ctrl+Arrows
for small — Cmd+Arrows on macOS —, Shift+Arrows for large; see Keyboard Shortcuts). Valid values are whole
integers from 10 to 2000 px; invalid or missing values fall back to the defaults
(250 / 500), and oversized values are clamped to the maximum. The small step must
always be strictly smaller than the large one: the settings modal blocks saving a
pair that violates it, and `mergeSettings` repairs an inconsistent pair (e.g. a
hand-edited file) by clamping the small step below the kept large value — if no
smaller step exists under a minimum-sized large value, both fields fall back to the
defaults. Pan is always clamped
so no image edge can appear inside the window when it overflows; pan is forced to
centered (0) for any dimension in which the image fits. Slideshow mode is always
fitted, so pan commands are inert there.

### `restoreWindowSizePosition`

When on, the window size, position and fullscreen state are saved to
`<app data dir>/pictrain/window.json` on close and restored on launch
(best effort — a failed restore never blocks startup). The restore runs in
the backend before the window is shown, so the user never sees the window
flash in the default position and size. When the saved state is fullscreen,
only fullscreen is restored — the OS manages the size and position in
fullscreen mode, so they are not set.

Note on Wayland: the window manager — not the client — places the window,
so the position cannot be restored there (the size still is). The saved
position is `(0, 0)` on Wayland because clients cannot query it. Position
restore works on X11 and on macOS/Windows.

### `hideOverlayAfterSeconds`

How long the overlay chrome (activity bar, arrows, thumbnail strip, bottom
bar — everything shown/hidden by the shared `overlay-visible` class) stays
visible after the last pointer move. Stored in whole seconds; valid values
are `0`–`300` and the frontend clamps/validates on load (negative or
non-numeric values fall back to the default `2`). The value is applied live
when settings are saved — no viewer rebuild needed.

`0` means **never hide**: the chrome stays visible after every pointer move.
The instant hide on window leave is unchanged in every case — when the
pointer leaves the window entirely (Linux: native GTK leave-notify event;
elsewhere: window blur), the chrome hides immediately regardless of this
setting. The slideshow pill follows the same rule, since it shares the
`overlay-visible` class. Editing happens in Settings → Viewer ("Hide overlay
after"), stored next to the other top-level fields.

### `holdOverlayWhileHovered`

When on (default), the overlay chrome stays visible while the pointer hovers any
of its elements — the activity bar, arrows, topbar and bottom bar (thumbnail
strip + controls) — regardless of `hideOverlayAfterSeconds`. The hide timer only
runs when the pointer is outside those elements; leaving one starts a fresh
countdown from that moment. When off, the timed hide applies even while hovering.

This **never applies in slideshow mode** — there the pill always hides after
the set time, hovered or not. The instant hide on window leave/blur is unchanged
in every case, as are the `0` (never hide) semantics. Stored next to
`hideOverlayAfterSeconds`; edited in Settings → Viewer ("Hold the overlay
visible while hovering it").

## `slideshow`

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `interval` | number (seconds) | `5` | `> 0`, floored | Clamped to a minimum of **0.5 s** by the engine. The interval is the time the image is **shown after the transition is done** — the transition duration is excluded from it |
| `transition` | string | `"simple"` | `"simple"`, `"fade"`, `"slide"` | The slideshow image-swap animation. `"simple"` is the plain switch (no animation); `"fade"` crossfades the image; `"slide"` slides the image in from the side of the navigation direction (the old image slides out). Applied in slideshow mode only — browsing navigation swaps without animation, but in both modes the outgoing image stays on screen until the incoming one has loaded (PT-26), so navigation never blanks the stage. Also changeable in the slideshow pill's upward menu |
| `transitionDuration` | number (seconds) | `0.5` | `0.1`–`5` | The transition duration in seconds (clamped to the bounds). Excluded from the interval: the next slide fires `interval + transitionDuration` after the previous one. Ignored by the `simple` transition |
| `order` | string | `"sequential"` | `"sequential"`, `"random"` | Random order uses a Fisher-Yates permutation per cycle, with no immediate repeats |
| `repeat` | string | `"once"` | `"once"`, `"endless"` | `"once"` stops at the end of the list; `"endless"` wraps around (sequential) or reshuffles (random) |

The engine is the pure state machine in `src/slideshow.js` (idle → playing →
paused → stopped). It is re-created when the viewer is rebuilt; the settings
are re-applied on every save.

## `folderHandling`

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `expandMode` | string | `"never"` | `"never"`, `"always"`, `"always-recursive"`, `"ask"` | What to open around a single image — and whether folder scans include subfolders (see below) |
| `replace` | boolean | `true` | — | `true`: opening/dropping a list **replaces** the current list. `false`: it **appends** (skipping duplicates by path) |

### `expandMode`

Controls what happens when **exactly one image** is opened (drag & drop, file
explorer / CLI launch, or the in-app Open picker) — and folder-scan recursion:

| Mode | Single-image open | Folder open |
| --- | --- | --- |
| `"never"` (default) | the image alone | the folder itself, non-recursive |
| `"always"` | all images in the folder, the opened image selected | the folder itself, non-recursive |
| `"always-recursive"` | all images incl. sub-folders, the opened image selected | the folder scanned recursively |
| `"ask"` | dialog: No / Yes / Yes (recursive) — Yes preselected, Enter accepts, Esc opens the single image | the folder itself, non-recursive |

Expansion applies only to a single supported image **file** — a dropped
folder, multiple paths, or a non-image file keep the plain open flow. In
`ask` mode a dialog appears only when there is something extra to open, and
its options adapt to what the scans found:

- The folder holds additional images → **No / Yes**. When sub-folders also
  hold images, the dialog shows their count and the choices become
  **Yes (folder only) / Yes (everything)** — a plain "Yes" would be ambiguous
  with both counts known, and the recursive-style option is only offered
  then.
- The folder holds no other images, but its sub-folders do →
  **"Open images from sub-folders?"** with **No / Yes (recursive)** only.
- Nothing anywhere → no dialog; the single image opens.

In every variant the positive answer is preselected: **Left/Right arrows**
and **Tab/Shift+Tab** move the selection (wrapping at both ends; Tab stays
inside the dialog), **Enter** accepts the selected button, **Esc** (or No)
opens the single image. A newer drop cancels an open dialog — the newer
open wins (it either opens plainly or shows its own dialog); opening any
content also closes an open settings modal.

> Older versions stored a `folderHandling.recursive` boolean. It is ignored on
> load (there is no migration) — if you had subfolder scanning enabled, pick
> `"always-recursive"` once to restore it.

## `cachePolicy`

The disk caches (thumbnails under `<cache_dir>/pictrain/thumbnails/` and the
HEIC full-size transcode copies under `<cache_dir>/pictrain/full/`, PT-23)
are bounded so they can never grow without limit. The policy is stored in camelCase
JSON as `{ "mode": ..., "thumbnails": {...}, "full": {...} }` — one mode plus
a per-folder age/size limit.

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `mode` | string | `"limited"` | `"limited"` (Fast, default): bounded on-disk cache. `"onExit"` (Secure): the same bounded cache, deleted entirely when the app closes. `"neverCache"` (Very secure): nothing is written to disk — thumbnails and HEIC viewing copies are generated in memory |
| `thumbnails` | object | see below | Limits (ignored in neverCache mode, but stored and restored). Has `maxAgeHours` (number, hours — null = unlimited) and `maxSizeBytes` (number, bytes — null = unlimited) |
| `full` | object | see below | Limits for the full-size HEIC transcode cache (PT-23) — same fields. Settings files written before PT-23 lack this field; it falls back to the defaults on load |
| Default limits | object | `{ "maxAgeHours": 168, "maxSizeBytes": 268435456 }` | Both caches start at **7 days / 256 MiB** — small, generous, and easy to raise in Settings → Cache |

### Behavior

- **Fast (default)** — the cache folders are bounded by age and size.
- **Secure** — same boundaries as Fast, plus the cache is deleted on app exit (window close; crashes and forced kills are not hooked — see note below).
- **Very secure** — nothing is written to disk: `ensure_thumbnail` and `ensure_transcoded_image` (HEIC viewing copies, PT-23) return in-memory JPEG data URIs.

The boundaries are applied at startup (before the window is shown — nothing is in use) and after every settings save. In **Secure** mode, the cache folders are also cleared on exit; in **Very secure** mode, leftover files from an earlier Fast/Secure session are removed at startup and nothing is ever written.

- Age is measured from the cache file's modification time (oldest files go first).
- Size is measured across the whole folder; over-budget folders evict oldest files first.
- In both limited modes at least one limit must be set — the settings modal refuses to apply and the backend rejects an invalid save. Explicit `null` means unlimited (one of age/size may still be set).
- Files for images currently on screen are never evicted by a cleanup (the frontend passes the current list's source paths; a cache file matching one is kept).
- **Clear cache** (Settings → Cache) deletes everything in both cache folders (thumbnails and full-image copies) except files for images currently on screen. The current size is shown per folder and refreshes after clearing.

### Units and storage format

Storage is always base units — **hours** (integer) for age and **bytes** (integer)
for size. The modal displays hours/days and MB/GB: age shows in days when it is a
whole number of days (otherwise hours), size shows in GB when it is a whole number
of GiB (otherwise MB — never fractional, and the fallback is exact). Switching units
in the modal converts the value exactly (e.g. 256 MiB shows as `0.25 GB`), so the
stored value is never rounded by display logic. **Never** store `0` for a limit —
use explicit `null` (unlimited) instead. The backend stores and validates the raw
values; `load_settings` normalizes invalid folder policies (both limits unlimited in a
mode that uses limits) back to the defaults.

### Implementation notes

- `src-tauri/src/cache_policy.rs` — pure folder statistics, sweeps and clearing (unit-tested); used by the startup sweep in `lib.rs`, the exit clear (Secure mode) and the commands below.
- Commands: `get_cache_info` (per-folder bytes + file count), `clear_cache` and
  `cleanup_cache` (both take an optional `keepSources` list of source paths whose cache files must be kept — the frontend passes the images currently on screen).
- E2E test mode (`TAURI_WEBDRIVER_PORT` set) never touches the real user cache — the startup sweep is skipped there.
- Crashes and forced kills are not hooked: in Secure mode the exit clear runs on a normal window close. A file written before an unclean exit may survive until the next startup sweep (Fast/Secure) or is removed at next launch in Very secure mode.

## `shortcuts`

An object mapping a command id to a list of normalized binding strings (e.g. `"ctrl+shift+f"`). See [shortcuts.md](shortcuts.md) for the binding
format and the full command table.

Merge rules (`mergeShortcuts` in `src/shortcuts.js`):

- Unknown command ids are ignored.
- Each binding is normalized and deduplicated; invalid bindings are dropped.
- A command **missing** from the map gets its default bindings.
- A command with an explicit **empty array** stays unbound (the key does
  nothing).
- Conflicts (the same binding on two commands) are flagged in the modal.

## Updates (PT-5)

The **Updates tab** (between Shortcuts and About) and the update service
(`src/updater.js`) handle in-app updates:

- **Automatic checks** — `updateCheckInterval` (`off` / `daily` / `weekly`,
  default weekly). A check runs at startup when due and from an hourly
  timer whenever the interval says so. **Indicator-only by design**: an
  available update shows as a red dot on the settings buttons (viewer and
  landing) and a banner in the General tab — never a popup or overlay on
  startup.
- **Release channel** (PT-54) — `updateChannel` (`stable` / `preRelease`,
  default stable), selectable in the Updates tab. Stable checks the
  stable-release feed (final releases only — GitHub's "latest" excludes
  pre-releases); pre-release discovers the newest published release of any
  kind (RCs and finals) via the GitHub releases API at check time and checks
  that release's own manifest. Selecting a channel discards an offered
  update and re-checks immediately on the new channel — the re-check fires
  at selection; the setting itself is persisted by Apply/OK like any other
  edit. Details: [release.md](release.md) ("Update channels").
- **Manual check** — the "Check for updates" button in the Updates tab runs
  a check at any time, including while the interval is `off`.
- **Install** — only via the Update button (no auto-download). The download
  shows live progress; the app then relaunches (Linux/macOS) or the
  installer restarts it (Windows). deb/rpm installs prompt for admin rights
  before installing (the packages come straight from the GitHub release, not
  from a system repository).
- **Failure states** are worded per cause (no feed published yet — the
  pre-first-release state, network problems, signature rejection, …) and
  always expose the **raw error** in an "Error details" toggle with a copy
  button. Failures are never silent and never look like breakage when they
  are expected.
- **Unsupported installations** (pacman/AUR, dev/E2E builds) show a note
  instead — updates are managed by the system package manager, and no
  checks run for them.
- **macOS** — updates are enabled behind the one-time acknowledgment
  (`macosUpdatesAcknowledged`) with a red warning: unsigned builds may need
  a manual "Open Anyway" approval in System Settings → Privacy & Security
  after an update.
- Every bundle is minisign-verified and version-bound before it is
  installed, from the selected channel's feed — see
  [distribution.md](distribution.md) and [release.md](release.md).

## Backend model vs. frontend model

The backend (`settings.rs`) stores the file as camelCase JSON with enums as
lowercase/kebab-case strings. The frontend owns the authoritative defaults
and validation (`mergeSettings` in `src/settings.js`); the backend's
`load_settings` only guarantees structural validity (unknown keys ignored,
unknown enum values fall back to the catch-all variants). The two models
agree field-for-field — the frontend is the authority on what a valid value
is.
