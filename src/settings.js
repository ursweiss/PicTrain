// Settings: defaults, validation/merge and (inside Tauri) load/save + theme
// application. The pure parts (defaults, merge, theme application) are
// unit-tested; the Tauri invoke wrappers are thin and import-safe outside
// the webview.
//
// Keyboard shortcuts are validated by the shortcuts engine (src/shortcuts.js);
// this module merges them into the settings model.

import { mergeShortcuts, defaultShortcuts } from "./shortcuts.js";
import { icon } from "./icons.js";
import { invoke } from "@tauri-apps/api/core";

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "system",
  highlightColor: "#d97706",
  mouseWheelFunction: "next-previous",
  mouseWheelModifier: "ctrl",
  zoomAnchor: "mouse",
  holdNavigation: "load",
  panStepSmall: 250,
  panStepLarge: 500,
  restoreWindowSizePosition: true,
  hideOverlayAfterSeconds: 2,
  holdOverlayWhileHovered: true,
  slideshow: Object.freeze({
    interval: 5,
    transition: "simple",
    transitionDuration: 0.5,
    order: "sequential",
    repeat: "once",
  }),
  folderHandling: Object.freeze({
    expandMode: "never",
    replace: true,
  }),
  cachePolicy: Object.freeze({
    mode: "limited",
    thumbnails: Object.freeze({ maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 }),
    // Full-size HEIC transcode cache (PT-23) — same default limits.
    full: Object.freeze({ maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 }),
  }),
  shortcuts: Object.freeze(defaultShortcuts()),
  // Update service (PT-5): automatic check cadence (the backend stores it,
  // the frontend owns the timer), the last *successful* check (epoch ms,
  // null = never), and the macOS update acknowledgment gate (plan D2 —
  // macOS in-place updates stay gated until acknowledged). PT-54 adds the
  // release channel: `stable` (final releases only, the default) or
  // `preRelease` (also release candidates — discovered via the GitHub
  // releases API at check time).
  updateCheckInterval: "weekly",
  updateChannel: "stable",
  lastUpdateCheckAt: null,
  macosUpdatesAcknowledged: false,
});

const THEMES = ["system", "light", "dark"];
const MOUSE_WHEEL_FUNCTIONS = ["next-previous", "zoom"];
const SLIDESHOW_ORDERS = ["sequential", "random"];
const SLIDESHOW_REPEATS = ["once", "endless"];

/**
 * The selectable slideshow transitions, in dropdown order (the settings
 * dropdown and the pill menu iterate this list). `simple` is the default:
 * the plain switch (no animation).
 */
export const SLIDESHOW_TRANSITIONS = Object.freeze([
  Object.freeze({ value: "simple", label: "Simple" }),
  Object.freeze({ value: "fade", label: "Fade" }),
  Object.freeze({ value: "slide", label: "Slide" }),
]);

const SLIDESHOW_TRANSITION_VALUES = SLIDESHOW_TRANSITIONS.map((t) => t.value);

/**
 * The selectable folder-expansion modes, in radio order (PT-14). `never` is
 * the default: a single image opens alone and folders scan non-recursively.
 * `always` expands a single image to its folder; `always-recursive` includes
 * sub-folders (and makes folder opens scan sub-folders too); `ask` prompts
 * per single-image open (No / Yes / Yes (recursive)).
 */
export const FOLDER_EXPAND_MODES = Object.freeze([
  Object.freeze({ value: "never", label: "Never" }),
  Object.freeze({ value: "always", label: "Always" }),
  Object.freeze({ value: "always-recursive", label: "Always (recursive)" }),
  Object.freeze({ value: "ask", label: "Ask" }),
]);

const FOLDER_EXPAND_MODE_VALUES = FOLDER_EXPAND_MODES.map((m) => m.value);

/** Zoom anchor modes: zoom toward the pointer (or center of the stage when
 *  the pointer is outside the window), or always toward the center. */
export const ZOOM_ANCHOR_MODES = Object.freeze(["mouse", "center"]);

/**
 * What happens when a navigation key is held (PT-26): `load` (default) drops
 * repeat events while an image is loading — navigation advances at the load
 * rate and every image actually displays; `skip` lets repeats navigate
 * instantly (the legacy behavior — images are skipped until the key is
 * released, with the chrome shown during the hold).
 */
export const HOLD_NAVIGATION_MODES = Object.freeze(["load", "skip"]);

/** Modifier keys that can switch the wheel function to its opposite while held.
 *  The values are literal modifier keys (PT-38): `meta` is the Cmd key on
 *  macOS (Super/Win elsewhere) — the settings UI offers it on macOS only, so
 *  off macOS it is reachable only via a settings file copied from a Mac. */
export const MOUSE_WHEEL_MODIFIERS = Object.freeze(["ctrl", "meta", "shift", "alt"]);

/**
 * The selectable automatic update-check intervals, in radio order (PT-5).
 * `weekly` is the default (plan D5). `off` disables automatic checks — the
 * manual "Check for updates" button always works. The update service
 * (src/updater.js) maps these values to scheduling intervals.
 */
export const UPDATE_CHECK_INTERVALS = Object.freeze([
  Object.freeze({ value: "off", label: "Off" }),
  Object.freeze({ value: "daily", label: "Daily" }),
  Object.freeze({ value: "weekly", label: "Weekly" }),
]);

const UPDATE_CHECK_INTERVAL_VALUES = UPDATE_CHECK_INTERVALS.map((i) => i.value);

/**
 * The selectable update release channels, in radio order (PT-54). `stable`
 * is the default: final releases only (GitHub's "latest" — the channel's
 * unchanged endpoint). `preRelease` also receives release candidates (RCs):
 * the update service discovers the newest published release of any kind via
 * the GitHub releases API at check time and checks that release's own update
 * manifest — so finals appear here too, once published.
 */
export const UPDATE_CHANNELS = Object.freeze([
  Object.freeze({ value: "stable", label: "Stable" }),
  Object.freeze({ value: "preRelease", label: "Pre-release" }),
]);

const UPDATE_CHANNEL_VALUES = UPDATE_CHANNELS.map((c) => c.value);

/** Bounds for the keyboard-pan step sizes (pixels, whole numbers). */
export const PAN_STEP_MIN = 10;
export const PAN_STEP_MAX = 2000;

/** Bounds for the transition duration (seconds). */
export const TRANSITION_DURATION_MIN = 0.1;
export const TRANSITION_DURATION_MAX = 5;

/** Bounds for the overlay hide delay (seconds). `0` means "never hide" — the chrome stays visible after every pointer move. */
export const HIDE_OVERLAY_AFTER_SECONDS_MIN = 0;
export const HIDE_OVERLAY_AFTER_SECONDS_MAX = 300;

/** Human-readable label for a transition value (unknown → Simple). */
export function transitionLabel(value) {
  const match = SLIDESHOW_TRANSITIONS.find((t) => t.value === value);
  return match ? match.label : SLIDESHOW_TRANSITIONS[0].label;
}

function asBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function asEnum(value, allowed, fallback) {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

function asTransitionDuration(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  // Round to 0.1 s so stepper-style arithmetic never yields 0.7999999999999999.
  return Math.min(Math.max(Math.round(n * 10) / 10, TRANSITION_DURATION_MIN), TRANSITION_DURATION_MAX);
}

/** Validates a wheel modifier key — unknown values fall back to the default. */
function asMouseWheelModifier(value, fallback) {
  return typeof value === "string" && MOUSE_WHEEL_MODIFIERS.includes(value) ? value : fallback;
}

/** Validates a zoom anchor mode — unknown values fall back to the default. */
function asZoomAnchor(value, fallback) {
  return typeof value === "string" && ZOOM_ANCHOR_MODES.includes(value) ? value : fallback;
}

/** Validates a pan step size (whole pixels, bounded) — invalid values fall back to `fallback`. */
function asPanStep(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < PAN_STEP_MIN) return fallback;
  return Math.min(Math.floor(n), PAN_STEP_MAX);
}

/**
 * Enforces the small < large invariant on an already-validated pair. If the
 * values are individually valid but small is not strictly smaller than large,
 * the small step is clamped below the (kept) large value. That repair is
 * impossible only when the large step sits at the minimum (no room for a
 * smaller one) — then both fields fall back to the documented defaults.
 */
function repairPanStepPair(small, large) {
  if (small < large) return [small, large];
  if (large > PAN_STEP_MIN) return [large - 1, large];
  return [DEFAULT_SETTINGS.panStepSmall, DEFAULT_SETTINGS.panStepLarge];
}

function asPositiveNumber(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

/** Integer seconds in [0, 300]. `0` is meaningful (never hide) — only negative/invalid values fall back to the default. */
function asHideOverlayAfterSeconds(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < HIDE_OVERLAY_AFTER_SECONDS_MIN) return fallback;
  return Math.min(Math.floor(n), HIDE_OVERLAY_AFTER_SECONDS_MAX);
}

/**
 * Last update-check timestamp (epoch ms, PT-5): positive integers pass
 * through, an explicit null/absent value keeps the fallback, and anything
 * invalid becomes null ("never checked") so the scheduler simply retries —
 * a corrupt timestamp must never block update checks.
 */
function asOptionalTimestamp(value, fallback) {
  if (value === null || value === undefined) return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

function asHexColor(value, fallback) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

// --- Cache policy ─────────────────────────────────────────────────────────────
// Storage is base units (hours, bytes); the UI displays hours/days and MB/GB.
// "Unlimited" is stored as null (never 0) so the two states are distinguishable.
const CACHE_POLICY_MODES = ["limited", "onExit", "neverCache"];
const DEFAULT_FOLDER_POLICY = { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 }; // 7 days / 256 MiB
const GB = 1024 * 1024 * 1024;
const MB = 1024 * 1024;

/** Positive integer, or null when the value is explicitly unlimited (null). Invalid values fall back to `fallback` — a typo must never silently disable a limit. */
function asOptionalLimit(value, fallback) {
  if (value === null || value === undefined) return null; // explicit unlimited — keep
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback; // invalid → safe default
  return Math.floor(n);
}

/** Validates a folder policy: an absent field falls back to the default, an explicit null/invalid value is treated as unlimited. */
function asFolderPolicy(value) {
  const v = value && typeof value === "object" ? value : {};
  const age = "maxAgeHours" in v ? asOptionalLimit(v.maxAgeHours, DEFAULT_FOLDER_POLICY.maxAgeHours) : DEFAULT_FOLDER_POLICY.maxAgeHours;
  const size = "maxSizeBytes" in v ? asOptionalLimit(v.maxSizeBytes, DEFAULT_FOLDER_POLICY.maxSizeBytes) : DEFAULT_FOLDER_POLICY.maxSizeBytes;
  return { maxAgeHours: age, maxSizeBytes: size };
}

/** True when the folder policy has at least one positive limit. */
function hasLimit(folder) {
  const age = Number(folder?.maxAgeHours);
  const size = Number(folder?.maxSizeBytes);
  return (Number.isFinite(age) && age > 0) || (Number.isFinite(size) && size > 0);
}

/** Validates the whole cache policy: limited/onExit modes require at least one limit (invalid folders fall back to the defaults); neverCache keeps stored values. */
function asCachePolicy(value) {
  const raw = value && typeof value === "object" ? value : {};
  const mode = asEnum(raw.mode, CACHE_POLICY_MODES, DEFAULT_SETTINGS.cachePolicy.mode);
  const policy = {
    mode,
    thumbnails: asFolderPolicy(raw.thumbnails),
    full: asFolderPolicy(raw.full),
  };
  if (mode === "neverCache") return policy; // limits are ignored in neverCache mode — keep the stored values
  if (!hasLimit(policy.thumbnails)) policy.thumbnails = { ...DEFAULT_FOLDER_POLICY };
  if (!hasLimit(policy.full)) policy.full = { ...DEFAULT_FOLDER_POLICY };
  return policy;
}

/** Displays an age (hours, or null) in the largest whole unit: days when whole, otherwise hours. */
export function ageToDisplay(hours) {
  if (!Number.isFinite(hours) || hours <= 0) return null;
  if (hours % 24 === 0 && hours / 24 >= 1) return { value: hours / 24, unit: "d" };
  return { value: Math.floor(hours), unit: "h" };
}

/** Displays a size (bytes, or null) in GB only when it is a whole number of GiB; otherwise MB. */
export function sizeToDisplay(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes % GB === 0 && bytes >= GB) return { value: bytes / GB, unit: "gb" };
  // Round to whole MiB — settings written by this app are always whole MB/GB.
  return { value: Math.max(1, Math.round(bytes / MB)), unit: "mb" };
}

/** Converts a display value + unit (h|d) back to hours. */
export function ageFromDisplay(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const hours = unit === "d" ? n * 24 : n;
  return Math.floor(hours) > 0 ? Math.floor(hours) : null;
}

/** Converts a display value + unit (mb|gb) back to bytes. */
export function sizeFromDisplay(value, unit) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const bytes = unit === "gb" ? n * GB : n * MB;
  return Math.floor(bytes) > 0 ? Math.floor(bytes) : null;
}

/**
 * Order in which the theme quick-cycle button cycles: system → light → dark
 * → system. Exported for the landing/footer buttons.
 */
export const THEME_CYCLE = Object.freeze(["system", "light", "dark"]);

/**
 * Returns the next theme in the quick-cycle order. Unknown or missing values
 * fall back to "system".
 */
export function cycleTheme(current) {
  // Unknown values index to -1, which wraps to the first entry (system).
  const idx = THEME_CYCLE.indexOf(current);
  return THEME_CYCLE[(idx + 1) % THEME_CYCLE.length];
}

const THEME_NAMES = Object.freeze({ light: "Light", dark: "Dark", system: "System" });

/**
 * Inline-SVG icon markup shown on the theme quick-cycle button for a theme.
 * The icons come from the shared icons module (src/icons.js) — never font
 * glyphs. Unknown values fall back to the system icon.
 */
export function themeIcon(theme) {
  return icon(theme) || icon("system");
}

/** Human-readable name for a theme. */
export function themeName(theme) {
  return THEME_NAMES[theme] ?? THEME_NAMES.system;
}

/**
 * Tooltip/aria-label text for the theme quick-cycle button: the current
 * theme plus the theme it will switch to.
 */
export function themeButtonLabel(theme) {
  const next = cycleTheme(theme);
  return `Theme: ${themeName(theme)} — click to switch to ${themeName(next)}`;
}

/**
 * Merges a partial settings object over the defaults, validating every
 * field. Unknown or invalid values fall back to the defaults; a pan step pair
 * that is individually valid but violates small < large is repaired (the small
 * step is clamped below the kept large value).
 *
 * `platform` (PT-38: "macos" | "linux" | "windows", from the backend
 * `get_platform` command) makes the shortcut defaults platform-aware — on
 * macOS missing commands get the Cmd-form defaults, elsewhere the Ctrl-form
 * ones. Omit it (or pass anything else) for the non-macOS behavior.
 */
export function mergeSettings(partial = {}, platform) {
  const raw = partial && typeof partial === "object" ? partial : {};
  const slideshow = raw.slideshow && typeof raw.slideshow === "object" ? raw.slideshow : {};
  const folderHandling =
    raw.folderHandling && typeof raw.folderHandling === "object" ? raw.folderHandling : {};
  const panStepSmall = asPanStep(raw.panStepSmall, DEFAULT_SETTINGS.panStepSmall);
  const panStepLarge = asPanStep(raw.panStepLarge, DEFAULT_SETTINGS.panStepLarge);
  const [resolvedPanStepSmall, resolvedPanStepLarge] = repairPanStepPair(panStepSmall, panStepLarge);

  return {
    theme: asEnum(raw.theme, THEMES, DEFAULT_SETTINGS.theme),
    highlightColor: asHexColor(raw.highlightColor, DEFAULT_SETTINGS.highlightColor),
    mouseWheelFunction: asEnum(
      raw.mouseWheelFunction,
      MOUSE_WHEEL_FUNCTIONS,
      DEFAULT_SETTINGS.mouseWheelFunction,
    ),
    mouseWheelModifier: asMouseWheelModifier(raw.mouseWheelModifier, DEFAULT_SETTINGS.mouseWheelModifier),
    zoomAnchor: asZoomAnchor(raw.zoomAnchor, DEFAULT_SETTINGS.zoomAnchor),
    holdNavigation: asEnum(raw.holdNavigation, HOLD_NAVIGATION_MODES, DEFAULT_SETTINGS.holdNavigation),
    panStepSmall: resolvedPanStepSmall,
    panStepLarge: resolvedPanStepLarge,
    restoreWindowSizePosition: asBoolean(
      raw.restoreWindowSizePosition,
      DEFAULT_SETTINGS.restoreWindowSizePosition,
    ),
    hideOverlayAfterSeconds: asHideOverlayAfterSeconds(
      raw.hideOverlayAfterSeconds,
      DEFAULT_SETTINGS.hideOverlayAfterSeconds,
    ),
    holdOverlayWhileHovered: asBoolean(
      raw.holdOverlayWhileHovered,
      DEFAULT_SETTINGS.holdOverlayWhileHovered,
    ),
    slideshow: {
      interval: asPositiveNumber(slideshow.interval, DEFAULT_SETTINGS.slideshow.interval),
      transition: asEnum(
        slideshow.transition,
        SLIDESHOW_TRANSITION_VALUES,
        DEFAULT_SETTINGS.slideshow.transition,
      ),
      transitionDuration: asTransitionDuration(
        slideshow.transitionDuration,
        DEFAULT_SETTINGS.slideshow.transitionDuration,
      ),
      order: asEnum(slideshow.order, SLIDESHOW_ORDERS, DEFAULT_SETTINGS.slideshow.order),
      repeat: asEnum(slideshow.repeat, SLIDESHOW_REPEATS, DEFAULT_SETTINGS.slideshow.repeat),
    },
    folderHandling: {
      expandMode: asEnum(
        folderHandling.expandMode,
        FOLDER_EXPAND_MODE_VALUES,
        DEFAULT_SETTINGS.folderHandling.expandMode,
      ),
      replace: asBoolean(folderHandling.replace, DEFAULT_SETTINGS.folderHandling.replace),
    },
    cachePolicy: asCachePolicy(raw.cachePolicy),
    shortcuts: mergeShortcuts(raw.shortcuts, platform),
    updateCheckInterval: asEnum(
      raw.updateCheckInterval,
      UPDATE_CHECK_INTERVAL_VALUES,
      DEFAULT_SETTINGS.updateCheckInterval,
    ),
    updateChannel: asEnum(
      raw.updateChannel,
      UPDATE_CHANNEL_VALUES,
      DEFAULT_SETTINGS.updateChannel,
    ),
    lastUpdateCheckAt: asOptionalTimestamp(raw.lastUpdateCheckAt, DEFAULT_SETTINGS.lastUpdateCheckAt),
    macosUpdatesAcknowledged: asBoolean(
      raw.macosUpdatesAcknowledged,
      DEFAULT_SETTINGS.macosUpdatesAcknowledged,
    ),
  };
}

/**
 * Loads settings from the backend (Tauri). Throws when not running inside
 * the Tauri webview — callers should fall back to the defaults.
 */
export async function loadSettings() {
  const raw = await invoke("get_settings");
  return mergeSettings(raw);
}

/**
 * Persists settings through the backend (Tauri). Returns the merged settings
 * that were written. Throws when not running inside the Tauri webview.
 */
export async function saveSettings(settings) {
  const merged = mergeSettings(settings);
  await invoke("save_settings", { settings: merged });
  return merged;
}

/**
 * Applies the theme and highlight color to the document.
 *
 * - Sets `data-theme` on the root element ("light", "dark" or "system").
 * - Sets the `--highlight` CSS variable to the configured highlight color.
 * - For the "system" theme, resolves the live OS preference through
 *   `prefers-color-scheme` and listens for changes; the returned cleanup
 *   removes the listener. When `matchMedia` is unavailable, the unresolved
 *   "system" theme is kept so CSS media queries can still apply.
 *
 * Returns a cleanup function.
 */
export function applyTheme(settings, { root = document.documentElement, matchMedia } = {}) {
  const s = mergeSettings(settings);
  root.style.setProperty("--highlight", s.highlightColor);

  const theme = s.theme === "light" || s.theme === "dark" ? s.theme : "system";
  const media =
    theme === "system" && typeof window !== "undefined"
      ? matchMedia
        ? matchMedia("(prefers-color-scheme: dark)")
        : typeof window.matchMedia === "function"
          ? window.matchMedia("(prefers-color-scheme: dark)")
          : null
      : null;

  if (theme !== "system") {
    root.setAttribute("data-theme", theme);
    return () => {};
  }

  if (media) {
    const apply = () => root.setAttribute("data-theme", media.matches ? "dark" : "light");
    apply();
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", apply);
      return () => media.removeEventListener("change", apply);
    }
    if (typeof media.addListener === "function") {
      media.addListener(apply);
      return () => media.removeListener(apply);
    }
    return () => {};
  }

  root.setAttribute("data-theme", "system");
  return () => {};
}
