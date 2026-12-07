# Settings reference

Settings live as pretty-printed JSON at
`<app data dir>/pictrain/settings.json`:

- Linux: `~/.local/share/pictrain/settings.json`
- macOS: `~/Library/Application Support/pictrain/settings.json`
- Windows: `%APPDATA%\pictrain\settings.json`

The backend (`src-tauri/src/settings.rs`) loads and saves the file. The
frontend (`src/settings.js`) validates and merges it over the defaults on
every load — unknown or invalid values fall back to the defaults. The
settings modal (General / Slideshow / File & Folder / Shortcuts tabs) edits
all of these. The General tab exposes the theme (System / Light / Dark); the
landing screen and the viewer footer also carry a quick-cycle button that
moves through the three themes and persists the choice immediately.

## Top-level fields

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `theme` | string | `"system"` | `"light"`, `"dark"`, `"system"` | Stored and applied at startup; see note below |
| `highlightColor` | string | `"#3b82f6"` | `#rrggbb` (hex) | Sets the `--highlight` CSS variable |
| `mouseWheelFunction` | string | `"next-previous"` | `"next-previous"`, `"zoom"` | What the mouse wheel does while viewing |
| `restoreWindowSizePosition` | boolean | `true` | — | Save/restore window size, position & fullscreen state |
| `slideshow` | object | see below | — | Slideshow defaults |
| `folderHandling` | object | see below | — | Folder handling defaults |
| `shortcuts` | object | `{}` | — | Command id → list of bindings (see below) |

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
active thumbnails, focus rings, the slideshow pill accent, etc.

### `mouseWheelFunction`

- `"next-previous"` (default): wheel steps through the previous/next image —
  one image per wheel click (a fast flick of three clicks moves three images).
  Each event fires one step regardless of the delta scale, so fast flicks,
  slow clicks, trackpads and line-mode wheels all behave the same way. Events
  arriving within 30 ms of the previous step are treated as a single click
  (browser-split notches) and collapse into one step.
- `"zoom"`: wheel zooms in/out (throttled, 90 ms between steps).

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

## `slideshow`

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `interval` | number (seconds) | `5` | `> 0`, floored | Clamped to a minimum of **0.5 s** by the engine. The interval is the time the image is **shown after the transition is done** — the transition duration is excluded from it |
| `transition` | string | `"simple"` | `"simple"`, `"fade"`, `"slide"` | The slideshow image-swap animation. `"simple"` is the plain switch (no animation); `"fade"` crossfades the image; `"slide"` slides the image in from the side of the navigation direction (the old image slides out). Applied in slideshow mode only — browsing navigation stays an instant swap. Also changeable in the slideshow pill's upward menu |
| `transitionDuration` | number (seconds) | `0.5` | `0.1`–`5` | The transition duration in seconds (clamped to the bounds). Excluded from the interval: the next slide fires `interval + transitionDuration` after the previous one. Ignored by the `simple` transition |
| `order` | string | `"sequential"` | `"sequential"`, `"random"` | Random order uses a Fisher-Yates permutation per cycle, with no immediate repeats |
| `repeat` | string | `"once"` | `"once"`, `"endless"` | `"once"` stops at the end of the list; `"endless"` wraps around (sequential) or reshuffles (random) |

The engine is the pure state machine in `src/slideshow.js` (idle → playing →
paused → stopped). It is re-created when the viewer is rebuilt; the settings
are re-applied on every save.

## `folderHandling`

| Field | Type | Default | Valid values | Notes |
| --- | --- | --- | --- | --- |
| `recursive` | boolean | `false` | — | Include images in subfolders when scanning folders |
| `replace` | boolean | `true` | — | `true`: opening/dropping a list **replaces** the current list. `false`: it **appends** (skipping duplicates by path) |

## `shortcuts`

An object mapping a command id to a list of normalized binding strings
(e.g. `"ctrl+shift+f"`). See [shortcuts.md](shortcuts.md) for the binding
format and the full command table.

Merge rules (`mergeShortcuts` in `src/shortcuts.js`):

- Unknown command ids are ignored.
- Each binding is normalized and deduplicated; invalid bindings are dropped.
- A command **missing** from the map gets its default bindings.
- A command with an explicit **empty array** stays unbound (the key does
  nothing).
- Conflicts (the same binding on two commands) are flagged in the modal.

## Backend model vs. frontend model

The backend (`settings.rs`) stores the file as camelCase JSON with enums as
lowercase/kebab-case strings. The frontend owns the authoritative defaults
and validation (`mergeSettings` in `src/settings.js`); the backend's
`load_settings` only guarantees structural validity (unknown keys ignored,
unknown enum values fall back to the catch-all variants). The two models
agree field-for-field — the frontend is the authority on what a valid value
is.
