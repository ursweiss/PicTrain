// Settings: defaults, validation/merge and (inside Tauri) load/save + theme
// application. The pure parts (defaults, merge, theme application) are
// unit-tested; the Tauri invoke wrappers are thin and import-safe outside
// the webview.
//
// Keyboard shortcuts are validated by the shortcuts engine (src/shortcuts.js);
// this module merges them into the settings model.

import { mergeShortcuts, defaultShortcuts } from "./shortcuts.js";

export const DEFAULT_SETTINGS = Object.freeze({
  theme: "system",
  highlightColor: "#3b82f6",
  mouseWheelFunction: "next-previous",
  restoreWindowSizePosition: true,
  slideshow: Object.freeze({
    interval: 5,
    transition: "simple",
    order: "sequential",
    repeat: "once",
  }),
  folderHandling: Object.freeze({
    recursive: false,
    replace: true,
  }),
  shortcuts: Object.freeze(defaultShortcuts()),
});

const THEMES = ["system", "light", "dark"];
const MOUSE_WHEEL_FUNCTIONS = ["next-previous", "zoom"];
const SLIDESHOW_ORDERS = ["sequential", "random"];
const SLIDESHOW_REPEATS = ["once", "endless"];

function asBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function asEnum(value, allowed, fallback) {
  return typeof value === "string" && allowed.includes(value) ? value : fallback;
}

function asPositiveNumber(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.floor(n);
}

function asHexColor(value, fallback) {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value) ? value : fallback;
}

/**
 * Merges a partial settings object over the defaults, validating every
 * field. Unknown or invalid values fall back to the defaults.
 */
export function mergeSettings(partial = {}) {
  const raw = partial && typeof partial === "object" ? partial : {};
  const slideshow = raw.slideshow && typeof raw.slideshow === "object" ? raw.slideshow : {};
  const folderHandling =
    raw.folderHandling && typeof raw.folderHandling === "object" ? raw.folderHandling : {};

  return {
    theme: asEnum(raw.theme, THEMES, DEFAULT_SETTINGS.theme),
    highlightColor: asHexColor(raw.highlightColor, DEFAULT_SETTINGS.highlightColor),
    mouseWheelFunction: asEnum(
      raw.mouseWheelFunction,
      MOUSE_WHEEL_FUNCTIONS,
      DEFAULT_SETTINGS.mouseWheelFunction,
    ),
    restoreWindowSizePosition: asBoolean(
      raw.restoreWindowSizePosition,
      DEFAULT_SETTINGS.restoreWindowSizePosition,
    ),
    slideshow: {
      interval: asPositiveNumber(slideshow.interval, DEFAULT_SETTINGS.slideshow.interval),
      transition:
        typeof slideshow.transition === "string" && slideshow.transition.length > 0
          ? slideshow.transition
          : DEFAULT_SETTINGS.slideshow.transition,
      order: asEnum(slideshow.order, SLIDESHOW_ORDERS, DEFAULT_SETTINGS.slideshow.order),
      repeat: asEnum(slideshow.repeat, SLIDESHOW_REPEATS, DEFAULT_SETTINGS.slideshow.repeat),
    },
    folderHandling: {
      recursive: asBoolean(folderHandling.recursive, DEFAULT_SETTINGS.folderHandling.recursive),
      replace: asBoolean(folderHandling.replace, DEFAULT_SETTINGS.folderHandling.replace),
    },
    shortcuts: mergeShortcuts(raw.shortcuts),
  };
}

/**
 * Loads settings from the backend (Tauri). Throws when not running inside
 * the Tauri webview — callers should fall back to the defaults.
 */
export async function loadSettings() {
  const { invoke } = await import("@tauri-apps/api/core");
  const raw = await invoke("get_settings");
  return mergeSettings(raw);
}

/**
 * Persists settings through the backend (Tauri). Returns the merged settings
 * that were written. Throws when not running inside the Tauri webview.
 */
export async function saveSettings(settings) {
  const { invoke } = await import("@tauri-apps/api/core");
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
