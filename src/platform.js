// OS platform vocabulary (PT-38): the frontend learns the OS family once at
// bootstrap (the backend `get_platform` command) and derives modifier-key
// naming and shortcut defaults from it — Cmd on macOS, Ctrl elsewhere. Pure
// functions only, no DOM, no Tauri — unit-testable in isolation.

/** The platform tags the backend `get_platform` command can return. */
export const PLATFORM_TAGS = Object.freeze(["macos", "linux", "windows"]);

/** True when `value` is one of the known platform tags. */
export function isPlatformTag(value) {
  return PLATFORM_TAGS.includes(value);
}

/** True when the app runs on macOS — the only platform with a Cmd key. */
export function isMacOS(platform) {
  return platform === "macos";
}

/** The user-facing name of the primary modifier: "Cmd" on macOS, "Ctrl"
 *  everywhere else (tooltips, settings labels, display strings). */
export function primaryModifierName(platform) {
  return isMacOS(platform) ? "Cmd" : "Ctrl";
}
