// Keyboard shortcuts engine: keybinding parsing, matching, conflict
// detection and reset-to-defaults. Pure logic — no DOM, no Tauri — so it can
// be unit-tested in isolation.
//
// Binding format: "ctrl+shift+f", "F11", "space", "=", "ctrl+,".
//   - modifiers: ctrl (the Ctrl key), meta (Cmd on macOS, Super/Win elsewhere
//     — written "cmd"/"command"/"meta"/"super"), shift, alt. On macOS the two
//     primary modifiers are distinct keys; elsewhere the legacy fold is kept
//     — "ctrl" matches Ctrl and the meta key (see matchesEvent, PT-38).
//   - the final segment is the key. Aliases: "space"/" " for Space,
//     "esc"/"escape", "del"/"delete", "plus"/"+", "minus"/"-".
// A binding is stored normalized (lowercase, modifiers in a canonical
// order) so conflict detection is exact.
//
// Matching uses the PHYSICAL key (event.code) for digits, named keys and
// numpad tokens; LETTERS use the produced character (event.key) — the
// physical code names the US key position, and on swapped layouts (QWERTZ:
// the key labeled "Z" has code KeyY; AZERTY: the key labeled "A" has code
// KeyQ) or non-Latin alphabets (Russian: the key labeled "Ф" has code KeyA)
// the code letter is not the keycap the user pressed (PT-53):
//   - letters keep single-char tokens ("f", "z", "ф", "あ") — recorded from
//     the produced character when it is a letter of ANY script, matched by
//     the event's produced character on a NON-numpad key: a letter binding
//     fires on the key labeled with that letter on the user's layout. Latin
//     tokens additionally match the US key position when the layout places a
//     NON-Latin letter there, so the Latin defaults stay usable on e.g.
//     Russian/Greek/Japanese keyboards.
//   - digits keep single-char tokens ("1") — matched by their physical codes
//     (Digit1), so they never fire on a numpad press.
//   - numpad keys carry explicit tokens ("numpad1", "numpadadd", …) matched
//     by their Numpad* codes — a numpad press can never fire a top-row binding.
//   - single-char symbols keep produced-character tokens ("+", ".") — the
//     symbol is produced by a shifted keypress (e.g. "+" is Shift+=), so the
//     shift state is implicit in the symbol itself. These match any event
//     producing that character, on a NON-numpad physical key.
//   - named keys (space, arrows, f1–f12, …) are matched by their codes.
// Keys with an empty event.code (missing/unsupported) fall back to the
// legacy produced-character matching for robustness.
//
// Each command may have MULTIPLE bindings. A command with an explicit empty
// binding list is unbound (the key does nothing). A command missing from the
// map gets its default bindings — platform-aware: on macOS the defaults use
// the Cmd (meta) modifier, elsewhere Ctrl (PT-38).

import { isMacOS } from "./platform.js";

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

// Modifier aliases → canonical modifier slots (PT-38): ctrl/control is the
// Ctrl key; cmd/command/meta/super is the meta key (Cmd on macOS, Super/Win
// elsewhere — the two are distinct bindings on macOS).
const CTRL_MODIFIER_ALIASES = new Set(["ctrl", "control"]);
const META_MODIFIER_ALIASES = new Set(["cmd", "command", "meta", "super"]);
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
  // Numpad keys (distinct from top-row digits/symbols — matched by code)
  "numpad0", "numpad1", "numpad2", "numpad3", "numpad4",
  "numpad5", "numpad6", "numpad7", "numpad8", "numpad9",
  "numpaddecimal", "numpadadd", "numpadsubtract", "numpadmultiply",
  "numpaddivide", "numpadenter",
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

// --- Code-based key identity ------------------------------------------------
// Physical codes (event.code) are layout-independent: "Digit1" is the key in
// the top row producing "1" on a US keyboard, while "Numpad1" is its numpad
// twin. Digit/named/numpad bindings are keyed by physical code so a top-row
// binding can never fire on the numpad, and vice versa. Letters are the
// exception (PT-53): the code names the US key position, so on swapped
// layouts (QWERTZ Y/Z, AZERTY Q/A) or non-Latin alphabets the code letter
// is not the pressed keycap — letter tokens carry the produced character
// instead (any script). Tokens are stored as canonical strings:
//   - letters keep single-char tokens ("f", "z", "ф", "あ") — the produced
//     character when it is a letter of any script, else the code's US letter
//     (fallback)
//   - digits keep single-char tokens ("1") — top row only, by code
//   - symbols keep produced-character tokens ("+", ".") — the symbol is a
//     shifted keypress (e.g. "+" is Shift+=), so the shift state is implicit
//   - numpad keys keep their full code token ("numpad1", "numpadadd")
//   - named keys keep their tokens ("space", "arrowleft") — matched by code
// Keys with an empty event.code (missing/unsupported) fall back to the legacy
// produced-character path for robustness.

/**
 * A single-letter token — any script (Latin, Cyrillic, Greek, Armenian,
 * CJK, …). PT-53: letters are identified by their produced character, on any
 * keyboard layout — the code names the US key position, which is not the
 * keycap a non-US layout (or a non-Latin alphabet) puts there.
 */
function isLetterToken(token) {
  return typeof token === "string" && /^[\p{L}]$/u.test(token);
}

/** A single LATIN-script letter (ASCII or accented — ß, å, đ, …). */
function isLatinLetterToken(token) {
  return typeof token === "string" && /^[\p{Script=Latin}]$/u.test(token);
}

function isSymbolToken(token) {
  return token.length === 1 && !/[a-z0-9]/.test(token) && !isLetterToken(token);
}

/**
 * Derives the binding token for an event from its PHYSICAL code (event.code):
 *   - letters → the PRODUCED character when it is a letter of ANY script
 *     (KeyA–KeyZ), else the code's US letter. The code names the US key
 *     position: on a swapped layout (QWERTZ: the key labeled "Z" is KeyY;
 *     AZERTY: the key labeled "A" is KeyQ) or a non-Latin alphabet (Russian:
 *     the key labeled "Ф" is KeyA) the code letter is not the pressed keycap,
 *     so the produced character defines the token (PT-53). The code letter is
 *     the fallback for events whose key is not a letter (Ctrl combos that
 *     deliver control characters, dead keys, missing event.key).
 *   - digits → the digit char (Digit0–Digit9) — top row only; a shifted digit
 *     produces a symbol (e.g. Shift+2 → "@"), recorded as the produced
 *     character instead (symbols carry no shift state — it is implicit).
 *   - numpad keys → the full lowercase code (e.g. "numpad1", "numpadadd")
 *   - single-character symbols → the produced character (e.g. Shift+= produces "+")
 *   - named keys → the normalized produced key, when it matches the code exactly
 * Returns null for unsupported/unknown codes (e.g. modifier-only keys).
 */
function tokenFromCode(event, code) {
  if (/^Key[A-Z]$/.test(code)) {
    const produced = normalizeKey(event.key ?? "");
    if (produced && isLetterToken(produced)) return produced;
    return code.charAt(3).toLowerCase();
  }
  if (/^Digit[0-9]$/.test(code)) {
    const produced = normalizeKey(event.key ?? "");
    if (produced && !/^[0-9]$/.test(produced)) return produced; // shifted digit → symbol
    return code.charAt(5);
  }
  if (code.startsWith("Numpad")) return code.toLowerCase();
  const produced = normalizeKey(event.key ?? "");
  if (!produced || MODIFIER_KEYS.has(produced)) return null;
  // A letter at any position (e.g. Russian ё on the US Backquote key) —
  // letters are recordable wherever the layout produces them (PT-53).
  if (isLetterToken(produced)) return produced;
  if (isSymbolToken(produced)) return produced;
  if (code.toLowerCase() === produced && KNOWN_KEYS.has(produced)) return produced;
  return null;
}

/**
 * Legacy fallback (no physical code — jsdom / legacy webviews): derives the
 * token from the produced character alone. Same rule set as the physical path,
 * minus code identity. Returns null for unsupported keys.
 */
function legacyTokenFromKey(event) {
  const produced = normalizeKey(event.key ?? "");
  if (!produced || MODIFIER_KEYS.has(produced)) return null;
  if (isSymbolToken(produced) || isLetterToken(produced) || /^[0-9]$/.test(produced)) return produced;
  if (KNOWN_KEYS.has(produced)) return produced;
  return null;
}

/**
 * Returns true when the binding `token` matches this event. Letters match by
 * their PRODUCED character on a non-numpad key — the same identity they are
 * recorded with (PT-53), so a letter binding fires on the key labeled with
 * that letter on the user's layout, not on a fixed physical position. Latin
 * letter tokens additionally match the US key position when the layout places
 * a NON-Latin letter there, so the Latin default bindings stay usable on
 * e.g. Russian/Greek/Japanese keyboards. Digits, named keys and numpad
 * tokens are matched by physical code; when event.code is missing the legacy
 * produced-character path is used for everything.
 */
function tokenMatchesEvent(token, event) {
  const code = typeof event.code === "string" ? event.code : "";
  if (!code) return normalizeKey(event.key ?? "") === token;
  if (isLetterToken(token)) {
    // Produced-character identity (PT-53). Numpad keys never produce letters,
    // but the guard keeps the top-row/numpad distinction airtight.
    const produced = normalizeKey(event.key ?? "");
    if (produced) {
      if (produced === token && !code.startsWith("Numpad")) return true;
      // Code-position fallback: the default bindings are Latin letters and
      // must keep firing on the US key position when the user's layout puts a
      // NON-Latin letter there (Russian Й on KeyQ, Greek σ on KeyS — without
      // this the Latin defaults would be dead on those keyboards). Where the
      // layout puts a different LATIN letter there (QWERTZ Y/Z swap, AZERTY
      // Q/A), produced-character identity is exclusive — the fallback must
      // never double-fire the swapped key.
      if (
        /^[a-z]$/.test(token) &&
        code === `Key${token.toUpperCase()}` &&
        !isLatinLetterToken(produced)
      ) {
        return true;
      }
      return false;
    }
    return code === `Key${token.toUpperCase()}`; // no usable produced key (pathological)
  }
  if (/^[0-9]$/.test(token)) return code === `Digit${token}`;
  if (isSymbolToken(token)) {
    const produced = normalizeKey(event.key ?? "");
    return produced === token && !code.startsWith("Numpad");
  }
  return code.toLowerCase() === token; // named keys + numpad tokens: exact code match
}

/**
 * Parses a binding string into a normalized object
 * `{ ctrl, meta, shift, alt, key }`, or null when invalid.
 *
 * Examples: "ctrl+shift+f" → { ctrl: true, meta: false, shift: true, alt: false, key: "f" }
 *           "meta+o"       → { ctrl: false, meta: true, shift: false, alt: false, key: "o" }
 *           "F11"          → { ctrl: false, meta: false, shift: false, alt: false, key: "f11" }
 *           "ctrl+,"       → { ctrl: true, meta: false, shift: false, alt: false, key: "," }
 *           "ctrl++"       → { ctrl: true, meta: false, shift: false, alt: false, key: "+" }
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
  let meta = false;
  let shift = false;
  let alt = false;
  for (const m of mods) {
    if (CTRL_MODIFIER_ALIASES.has(m)) {
      ctrl = true;
    } else if (META_MODIFIER_ALIASES.has(m)) {
      meta = true;
    } else if (m === "shift") {
      shift = true;
    } else if (m === "alt" || m === "option" || m === "altgr") {
      alt = true;
    } else {
      return null; // unknown modifier
    }
  }
  return { ctrl, meta, shift, alt, key };
}

/**
 * Formats a parsed binding as a canonical string, e.g. "ctrl+shift+f" or
 * "meta+o".
 */
export function formatBinding(binding) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b) return null;
  const parts = [];
  if (b.ctrl) parts.push("ctrl");
  if (b.meta) parts.push("meta");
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
 * On macOS the two primary modifiers are recorded distinctly: ctrlKey →
 * "ctrl", metaKey → "meta" — Cmd+Ctrl+A records "meta+ctrl+a" (PT-38).
 * Elsewhere the legacy fold is kept: Ctrl and the meta key (Super/Win) both
 * record as "ctrl". (On Linux the webview does not even deliver the Super
 * modifier with the key — see docs/shortcuts.md.)
 */
export function bindingFromEvent(event, platform) {
  if (!event) return null;
  const code = typeof event.code === "string" ? event.code : "";
  const key = code ? tokenFromCode(event, code) : legacyTokenFromKey(event);
  if (!key || MODIFIER_KEYS.has(key)) return null;
  const parts = [];
  if (isMacOS(platform)) {
    if (event.ctrlKey) parts.push("ctrl");
    if (event.metaKey) parts.push("meta");
  } else if (event.ctrlKey || event.metaKey) {
    parts.push("ctrl");
  }
  // Symbol tokens carry no shift state — the symbol IS the shifted keypress.
  if (event.shiftKey && !isSymbolToken(key)) parts.push("shift");
  if (event.altKey) parts.push("alt");
  parts.push(key);
  return normalizeBinding(parts.join("+"));
}

/**
 * Returns true when `binding` matches `event`. On macOS the modifiers are
 * exact: "ctrl" matches the Ctrl key only, "meta" the Cmd key only — Cmd and
 * Ctrl are different keys there (PT-38). Elsewhere the legacy primary-modifier
 * fold is kept: "ctrl" matches Ctrl and the meta key (Super/Win); a "meta"
 * binding still matches the meta key exactly (off macOS it can only arrive
 * via a settings file copied from a Mac — nothing records it there).
 * Letters are matched by their produced character on a non-numpad key — the
 * key labeled with that letter on the user's layout (PT-53); Latin tokens
 * additionally match the US key position when the layout puts a non-Latin
 * letter there, so the Latin defaults stay usable on non-Latin keyboards.
 * Digits and named keys use the physical key (event.code): Digit1 / Enter
 * never fire on a numpad press. Single-character symbols match any event
 * producing that character, on a
 * NON-numpad physical key (the symbol is produced by a shifted keypress, so
 * the shift state is implicit in the symbol itself); named keys and numpad
 * tokens match by code equality. Only single-character symbols are exempt
 * from the strict shift rule — they match on the produced char.
 */
export function matchesEvent(binding, event, platform) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b || !event) return false;
  if (isMacOS(platform)) {
    if (Boolean(b.ctrl) !== Boolean(event.ctrlKey)) return false;
    if (Boolean(b.meta) !== Boolean(event.metaKey)) return false;
  } else if (b.meta) {
    // A meta binding off macOS: the meta key is required; Ctrl matches exactly
    // alongside it (the legacy fold does not apply to meta bindings).
    if (!event.metaKey) return false;
    if (Boolean(b.ctrl) !== Boolean(event.ctrlKey)) return false;
  } else if (Boolean(b.ctrl) !== Boolean(event.ctrlKey || event.metaKey)) {
    return false; // legacy fold: "ctrl" matches Ctrl and the meta key
  }
  const symbol = isSymbolToken(b.key);
  if (!symbol && b.shift !== Boolean(event.shiftKey)) return false;
  if (b.alt !== Boolean(event.altKey)) return false;
  return tokenMatchesEvent(b.key, event);
}

// Numpad key tokens → their display labels ("Num <char>" — the top-row key is
// shown as its bare character instead). The char is US-layout: other layouts may
// produce a different character for the same physical key (documented).
const NUMPAD_DISPLAY = new Map([
  ["numpad0", "Num 0"], ["numpad1", "Num 1"], ["numpad2", "Num 2"],
  ["numpad3", "Num 3"], ["numpad4", "Num 4"],
  ["numpad5", "Num 5"], ["numpad6", "Num 6"], ["numpad7", "Num 7"],
  ["numpad8", "Num 8"], ["numpad9", "Num 9"],
  ["numpaddecimal", "Num ."],
  ["numpadadd", "Num +"],
  ["numpadsubtract", "Num -"],
  ["numpadmultiply", "Num *"],
  ["numpaddivide", "Num /"],
  ["numpadenter", "Num Enter"],
]);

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
  const numpad = NUMPAD_DISPLAY.get(key);
  if (numpad) return numpad;
  if (key.length === 1) return key.toUpperCase();
  const special = DISPLAY_KEYS.get(key);
  if (special) return special;
  if (/^f\d+$/.test(key)) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Returns a human-readable display string, e.g. "Ctrl+Shift+F". The meta
 * modifier displays as "Cmd" on macOS and "Super" elsewhere (a meta binding
 * can only appear off macOS via a settings file copied from a Mac — PT-38).
 */
export function formatBindingForDisplay(binding, platform) {
  const b = typeof binding === "string" ? parseBinding(binding) : binding;
  if (!b) return String(binding);
  const parts = [];
  if (b.ctrl) parts.push("Ctrl");
  if (b.meta) parts.push(isMacOS(platform) ? "Cmd" : "Super");
  if (b.shift) parts.push("Shift");
  if (b.alt) parts.push("Alt");
  parts.push(displayKey(b.key));
  return parts.join("+");
}

/** Returns the default bindings for every command: `{ commandId: [bindings] }`
 *  in canonical (ctrl) form — the platform-neutral source of truth. */
export function defaultShortcuts() {
  const map = {};
  for (const cmd of COMMANDS) map[cmd.id] = [...cmd.defaultBindings];
  return map;
}

/**
 * Applies the platform modifier to a list of canonical default bindings: on
 * macOS the primary-modifier token becomes "meta" (Cmd), elsewhere the
 * canonical "ctrl" form passes through unchanged (PT-38). The COMMANDS table
 * stores the canonical ctrl-form defaults; this is the single place the
 * platform distinction enters the default path.
 */
export function platformDefaultBindings(bindings, platform) {
  if (!isMacOS(platform)) return [...bindings];
  return bindings.map((b) => (b.startsWith("ctrl+") ? `meta+${b.slice("ctrl+".length)}` : b));
}

/** Returns the default bindings for a single command (platform-aware). */
export function defaultBindingsFor(commandId, platform) {
  const cmd = COMMAND_BY_ID[commandId];
  return cmd ? platformDefaultBindings(cmd.defaultBindings, platform) : [];
}

/**
 * Merges a partial shortcuts map (command id -> array of binding strings)
 * over the defaults.
 *
 * - Unknown command ids are ignored.
 * - Each binding is normalized and deduplicated; invalid bindings are dropped.
 * - A command missing from the map gets its default bindings — platform-aware
 *   (on macOS the Cmd-form defaults, elsewhere Ctrl-form; PT-38).
 * - A command with an explicit empty array stays unbound.
 *
 * Returns a fresh map covering every known command.
 */
export function mergeShortcuts(partial, platform) {
  const raw = partial && typeof partial === "object" ? partial : {};
  const out = {};
  for (const cmd of COMMANDS) {
    const list = Object.prototype.hasOwnProperty.call(raw, cmd.id) ? raw[cmd.id] : undefined;
    if (list === undefined) {
      out[cmd.id] = platformDefaultBindings(cmd.defaultBindings, platform);
      continue;
    }
    if (!Array.isArray(list)) {
      out[cmd.id] = platformDefaultBindings(cmd.defaultBindings, platform);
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
export function findCommand(bindings, event, platform) {
  if (!bindings || !event) return null;
  for (const cmd of COMMANDS) {
    const list = bindings[cmd.id];
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      if (matchesEvent(b, event, platform)) return cmd.id;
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
 * bindings (platform-aware).
 */
export function resetCommandToDefaults(bindings, commandId, platform) {
  const merged = mergeShortcuts(bindings, platform);
  merged[commandId] = defaultBindingsFor(commandId, platform);
  return merged;
}

/**
 * Returns a fresh map with every command reset to its default bindings
 * (platform-aware).
 */
export function resetAllToDefaults(platform) {
  const map = {};
  for (const cmd of COMMANDS) map[cmd.id] = defaultBindingsFor(cmd.id, platform);
  return map;
}
