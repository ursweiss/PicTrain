// Keyboard shortcuts engine: keybinding parsing, matching, conflict
// detection and reset-to-defaults. Pure logic — no DOM, no Tauri — so it can
// be unit-tested in isolation.
//
// Binding format: "ctrl+shift+f", "F11", "space", "=", "ctrl+,".
//   - modifiers: ctrl (or cmd/meta/super/command — all mean the primary
//     modifier, Ctrl on Linux/Windows and Cmd on macOS), shift, alt.
//   - the final segment is the key. Aliases: "space"/" " for Space,
//     "esc"/"escape", "del"/"delete", "plus"/"+", "minus"/"-".
// A binding is stored normalized (lowercase, modifiers in a canonical
// order) so conflict detection is exact.
//
// Each command may have MULTIPLE bindings. A command with an explicit empty
// binding list is unbound (the key does nothing). A command missing from the
// map gets its default bindings.

export const COMMANDS = Object.freeze([
  { id: "prev", label: "Previous image", defaultBindings: ["arrowleft", "arrowup"] },
  { id: "next", label: "Next image", defaultBindings: ["arrowright", "arrowdown"] },
  { id: "first", label: "First image", defaultBindings: ["home"] },
  { id: "last", label: "Last image", defaultBindings: ["end"] },
  { id: "zoomIn", label: "Zoom in", defaultBindings: ["+", "ctrl+="] },
  { id: "zoomOut", label: "Zoom out", defaultBindings: ["-", "ctrl+-"] },
  { id: "zoomFit", label: "Zoom fit", defaultBindings: ["0"] },
  { id: "zoomOriginal", label: "Zoom to 100%", defaultBindings: ["9"] },
  { id: "toggleZoomLevel", label: "Toggle fit/original zoom", defaultBindings: ["."] },
  { id: "panLeft", label: "Pan left", defaultBindings: ["ctrl+arrowleft"] },
  { id: "panRight", label: "Pan right", defaultBindings: ["ctrl+arrowright"] },
  { id: "panUp", label: "Pan up", defaultBindings: ["ctrl+arrowup"] },
  { id: "panDown", label: "Pan down", defaultBindings: ["ctrl+arrowdown"] },
  { id: "panLeftLarge", label: "Pan left (large step)", defaultBindings: ["shift+arrowleft"] },
  { id: "panRightLarge", label: "Pan right (large step)", defaultBindings: ["shift+arrowright"] },
  { id: "panUpLarge", label: "Pan up (large step)", defaultBindings: ["shift+arrowup"] },
  { id: "panDownLarge", label: "Pan down (large step)", defaultBindings: ["shift+arrowdown"] },
  { id: "toggleFullscreen", label: "Toggle fullscreen", defaultBindings: ["f", "ctrl+f"] },
  { id: "toggleSlideshow", label: "Toggle slideshow", defaultBindings: ["s", "ctrl+s", "space"] },
  { id: "toggleThumbnails", label: "Toggle thumbnails", defaultBindings: ["t", "ctrl+t"] },
  { id: "openImport", label: "Open / import files", defaultBindings: ["ctrl+o"] },
  { id: "openImportFolder", label: "Open / import folder", defaultBindings: ["ctrl+shift+o"] },
  { id: "settings", label: "Settings", defaultBindings: ["ctrl+comma"] },
  { id: "unloadImages", label: "Unload images", defaultBindings: ["ctrl+backspace"] },
  { id: "quit", label: "Quit", defaultBindings: ["ctrl+q"] },
]);

export const COMMAND_IDS = Object.freeze(COMMANDS.map((c) => c.id));

const COMMAND_BY_ID = Object.freeze(
  Object.fromEntries(COMMANDS.map((c) => [c.id, c])),
);

const MODIFIER_ALIASES = new Set(["ctrl", "control", "cmd", "command", "meta", "super"]);
const KNOWN_KEYS = new Set([
  "space", "escape", "enter", "return", "tab", "backspace", "delete",
  "insert", "home", "end", "pageup", "pagedown",
  "arrowleft", "arrowup", "arrowright", "arrowdown",
  "f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12",
  "plus", "minus", "comma", "period", "slash", "backslash", "semicolon",
  "quote", "bracketleft", "bracketright", "backquote", "grave",
  "equal", "minus", "add", "subtract", "multiply", "divide",
  "capslock", "numlock", "scrolllock", "pause", "printscreen", "screenshot",
  "contextmenu", "help", "volumeup", "volumedown", "volumemute",
]);

const KEY_ALIASES = new Map([
  [" ", "space"],
  ["spacebar", "space"],
  ["esc", "escape"],
  ["del", "delete"],
  ["ins", "insert"],
  ["cmd", "meta"],
  ["command", "meta"],
  ["super", "meta"],
  ["control", "ctrl"],
  ["option", "alt"],
  ["altgr", "alt"],
  ["plus", "+"],
  ["add", "+"],
  ["equal", "="],
  ["minus", "-"],
  ["subtract", "-"],
  ["comma", ","],
  ["period", "."],
  ["slash", "/"],
  ["backslash", "\\"],
  ["semicolon", ";"],
  ["quote", "'"],
  ["bracketleft", "["],
  ["bracketright", "]"],
  ["backquote", "`"],
  ["grave", "`"],
  ["numpadadd", "+"],
  ["numpadsubtract", "-"],
  ["numpadmultiply", "*"],
  ["numpaddivide", "/"],
  ["numpaddecimal", "."],
  ["enter", "enter"],
  ["return", "enter"],
  ["arrowleft", "arrowleft"],
  ["arrowup", "arrowup"],
  ["arrowright", "arrowright"],
  ["arrowdown", "arrowdown"],
]);

const MODIFIER_KEYS = new Set(["ctrl", "control", "shift", "alt", "meta", "command", "super"]);

/**
 * Normalizes a key name (event.key or a binding segment) to a canonical
 * lowercase form. Returns null for empty input.
 */
export function normalizeKey(key) {
  if (typeof key !== "string") return null;
  const raw = key.trim().toLowerCase();
  if (raw === "") {
    // A bare " " is Space; anything else whitespace-only is invalid.
    return key === " " ? "space" : null;
  }
  const aliased = KEY_ALIASES.get(raw);
  return aliased ?? raw;
}

/**
 * Parses a binding string into a normalized object
 * `{ ctrl, shift, alt, key }`, or null when invalid.
 *
 * Examples: "ctrl+shift+f" → { ctrl: true, shift: true, alt: false, key: "f" }
 *           "F11" → { ctrl: false, shift: false, alt: false, key: "f11" }
 *           "ctrl+," → { ctrl: true, shift: false, alt: false, key: "," }
 *           "ctrl++" → { ctrl: true, shift: false, alt: false, key: "+" }
 */
export function parseBinding(str) {
  if (typeof str !== "string") return null;
  let s = str.trim();
  if (!s) return null;

  // The key is the last segment. A key of "+" is written as "++" (e.g.
  // "ctrl++") or as a bare "+". A trailing "+" with nothing after it is a
  // missing key and is rejected.
  let keyRaw;
  let modPart;
  if (s === "+") {
    modPart = "";
    keyRaw = "+";
  } else if (s.endsWith("++")) {
    modPart = s.slice(0, -2);
    keyRaw = "+";
  } else if (s.endsWith("+")) {
    return null;
  } else {
    const idx = s.lastIndexOf("+");
    if (idx === -1) {
      modPart = "";
      keyRaw = s;
    } else {
      modPart = s.slice(0, idx);
      keyRaw = s.slice(idx + 1);
    }
  }

  const key = normalizeKey(keyRaw);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  if (key.length > 1 && !KNOWN_KEYS.has(key)) return null;

  const mods = modPart
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  let ctrl = false;
  let shift = false;
  let alt = false;
  for (const m of mods) {
    if (MODIFIER_ALIASES.has(m)) {
      ctrl = true;
    } else if (m === "shift") {
      shift = true;
    } else if (m === "alt" || m === "option" || m === "altgr") {
      alt = true;
    } else {
      return null; // unknown modifier
    }
  }
  return { ctrl, shift, alt, key };
}

/**
 * Formats a parsed binding as a canonical string, e.g. "ctrl+shift+f".
 */
export function formatBinding(binding) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b) return null;
  const parts = [];
  if (b.ctrl) parts.push("ctrl");
  if (b.shift) parts.push("shift");
  if (b.alt) parts.push("alt");
  parts.push(b.key);
  return parts.join("+");
}

/**
 * Normalizes a binding string. Returns the canonical string, or null when
 * the binding is invalid.
 */
export function normalizeBinding(str) {
  return formatBinding(str);
}

/**
 * Builds a binding string from a KeyboardEvent + its key, e.g. "ctrl+shift+f".
 * Uses the same primary-modifier semantics as the engine (Ctrl on
 * Linux/Windows, Cmd on macOS).
 */
export function bindingFromEvent(event) {
  if (!event) return null;
  const key = normalizeKey(event.key);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const parts = [];
  if (event.ctrlKey || event.metaKey) parts.push("ctrl");
  if (event.shiftKey) parts.push("shift");
  if (event.altKey) parts.push("alt");
  parts.push(key);
  return parts.join("+");
}

/**
 * Returns true when `binding` matches `event`. The "ctrl" modifier matches
 * both Ctrl and Cmd (metaKey).
 *
 * A single-character symbol binding (e.g. "+", ",", ".") matches the event
 * whose normalized key is that symbol, regardless of the shift state: the
 * symbol is produced by a shifted keypress (e.g. "+" is Shift+=), so the
 * shift state is implicit in the symbol itself. Letter/digit bindings keep
 * the strict shift rule — the case of the produced character is what
 * distinguishes "a" from "A".
 */
export function matchesEvent(binding, event) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b || !event) return false;
  const ctrl = Boolean(event.ctrlKey || event.metaKey);
  if (b.ctrl !== ctrl) return false;
  const symbol = b.key.length === 1 && !/[a-z0-9]/.test(b.key);
  if (!symbol && b.shift !== Boolean(event.shiftKey)) return false;
  if (b.alt !== Boolean(event.altKey)) return false;
  const key = normalizeKey(event.key);
  if (!key) return false;
  return b.key === key;
}

const DISPLAY_KEYS = new Map([
  ["space", "Space"],
  ["escape", "Esc"],
  ["enter", "Enter"],
  ["tab", "Tab"],
  ["backspace", "Backspace"],
  ["delete", "Delete"],
  ["insert", "Insert"],
  ["home", "Home"],
  ["end", "End"],
  ["pageup", "Page Up"],
  ["pagedown", "Page Down"],
  ["arrowleft", "←"],
  ["arrowup", "↑"],
  ["arrowright", "→"],
  ["arrowdown", "↓"],
]);

function displayKey(key) {
  if (key.length === 1) return key.toUpperCase();
  const special = DISPLAY_KEYS.get(key);
  if (special) return special;
  if (/^f\d+$/.test(key)) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Returns a human-readable display string, e.g. "Ctrl+Shift+F".
 */
export function formatBindingForDisplay(binding) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b) return String(binding);
  const parts = [];
  if (b.ctrl) parts.push("Ctrl");
  if (b.shift) parts.push("Shift");
  if (b.alt) parts.push("Alt");
  parts.push(displayKey(b.key));
  return parts.join("+");
}

/** Returns the default bindings for every command: `{ commandId: [bindings] }`. */
export function defaultShortcuts() {
  const map = {};
  for (const cmd of COMMANDS) map[cmd.id] = [...cmd.defaultBindings];
  return map;
}

/** Returns the default bindings for a single command. */
export function defaultBindingsFor(commandId) {
  const cmd = COMMAND_BY_ID[commandId];
  return cmd ? [...cmd.defaultBindings] : [];
}

/**
 * Merges a partial shortcuts map (command id -> array of binding strings)
 * over the defaults.
 *
 * - Unknown command ids are ignored.
 * - Each binding is normalized and deduplicated; invalid bindings are dropped.
 * - A command missing from the map gets its default bindings.
 * - A command with an explicit empty array stays unbound.
 *
 * Returns a fresh map covering every known command.
 */
export function mergeShortcuts(partial) {
  const raw = partial && typeof partial === "object" ? partial : {};
  const out = {};
  for (const cmd of COMMANDS) {
    const list = Object.prototype.hasOwnProperty.call(raw, cmd.id) ? raw[cmd.id] : undefined;
    if (list === undefined) {
      out[cmd.id] = [...cmd.defaultBindings];
      continue;
    }
    if (!Array.isArray(list)) {
      out[cmd.id] = [...cmd.defaultBindings];
      continue;
    }
    const valid = [];
    for (const b of list) {
      const n = normalizeBinding(b);
      if (n && !valid.includes(n)) valid.push(n);
    }
    out[cmd.id] = valid;
  }
  return out;
}

/**
 * Returns the first command (in COMMANDS order) whose bindings match `event`,
 * or null.
 */
export function findCommand(bindings, event) {
  if (!bindings || !event) return null;
  for (const cmd of COMMANDS) {
    const list = bindings[cmd.id];
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      if (matchesEvent(b, event)) return cmd.id;
    }
  }
  return null;
}

/**
 * Finds bindings shared by more than one command.
 * Returns `[{ binding, commands }]` sorted by binding.
 */
export function findConflicts(bindings) {
  const byBinding = new Map();
  const raw = bindings && typeof bindings === "object" ? bindings : {};
  for (const cmd of COMMANDS) {
    const list = raw[cmd.id];
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      const n = normalizeBinding(b);
      if (!n) continue;
      if (!byBinding.has(n)) byBinding.set(n, []);
      byBinding.get(n).push(cmd.id);
    }
  }
  const conflicts = [];
  for (const [binding, commands] of byBinding) {
    if (commands.length > 1) conflicts.push({ binding, commands });
  }
  conflicts.sort((a, b) => a.binding.localeCompare(b.binding));
  return conflicts;
}

/**
 * Returns the commands that use `binding`, or [].
 */
export function commandsUsingBinding(bindings, binding) {
  const n = normalizeBinding(binding);
  if (!n) return [];
  const raw = bindings && typeof bindings === "object" ? bindings : {};
  const out = [];
  for (const cmd of COMMANDS) {
    const list = raw[cmd.id];
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      if (normalizeBinding(b) === n) {
        out.push(cmd.id);
        break;
      }
    }
  }
  return out;
}

/**
 * Returns a new shortcuts map with the given command reset to its default
 * bindings.
 */
export function resetCommandToDefaults(bindings, commandId) {
  const merged = mergeShortcuts(bindings);
  merged[commandId] = [...defaultBindingsFor(commandId)];
  return merged;
}

/**
 * Returns a fresh map with every command reset to its default bindings.
 */
export function resetAllToDefaults() {
  return defaultShortcuts();
}
