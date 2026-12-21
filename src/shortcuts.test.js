import { describe, it, expect } from "vitest";
import {
  COMMANDS,
  COMMAND_IDS,
  parseBinding,
  normalizeBinding,
  formatBinding,
  formatBindingForDisplay,
  bindingFromEvent,
  matchesEvent,
  defaultShortcuts,
  defaultBindingsFor,
  platformDefaultBindings,
  mergeShortcuts,
  findCommand,
  findConflicts,
  commandsUsingBinding,
  resetCommandToDefaults,
  resetAllToDefaults,
  normalizeKey,
} from "./shortcuts.js";

// Builds a keydown-like fixture. Physical codes are derived from the key so
// most tests exercise the code-based path; pass `code: ""` to force the
// legacy (produced-character) fallback path, or an explicit code for a key
// whose physical layout differs from its produced character.
function evt(key, opts = {}) {
  const code = opts.code === undefined ? defaultCodeForKey(key) : opts.code;
  return { key, code, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...opts };
}

function defaultCodeForKey(key) {
  const k = String(key).trim();
  if (k === " ") return "Space";
  if (/^[a-z]$/i.test(k)) return `Key${k.toUpperCase()}`;
  if (/^[0-9]$/.test(k)) return `Digit${k}`;
  if (/^f\d+$/i.test(k)) return k.toUpperCase();
  if (["ArrowLeft", "ArrowUp", "ArrowRight", "ArrowDown"].includes(k)) return k;
  if (["Enter", "Escape"].includes(k)) return k;
  if (["Tab", "Backspace", "Delete", "Home", "End", "PageUp", "PageDown"].includes(k)) return k;
  if (["Control", "Shift"].includes(k) || k === "Alt" || k === "Meta") return `${k}Left`;
  // Symbols and unknown keys: leave code undefined (legacy fallback path).
  return "";
}

describe("COMMANDS", () => {
  it("defines all expected commands with defaults", () => {
    const ids = COMMANDS.map((c) => c.id);
    for (const id of [
      "prev", "next", "first", "last", "zoomIn", "zoomOut", "zoomFit",
      "zoomOriginal", "toggleZoomLevel", "panLeft", "panRight", "panUp", "panDown",
      "panLeftLarge", "panRightLarge", "panUpLarge", "panDownLarge",
      "toggleFullscreen", "toggleSlideshow", "toggleThumbnails",
      "openImport", "openImportFolder", "settings", "unloadImages", "quit",
    ]) {
      expect(ids).toContain(id);
    }
    expect(ids.length).toBe(COMMAND_IDS.length);
    for (const cmd of COMMANDS) {
      expect(cmd.defaultBindings.length).toBeGreaterThan(0);
      expect(cmd.label).toBeTruthy();
    }
  });

  it("uses unique command ids", () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("defaults pan commands to Ctrl/Shift+Arrow (each arrow configurable separately)", () => {
    const byId = Object.fromEntries(COMMANDS.map((c) => [c.id, c]));
    expect(byId.panLeft.defaultBindings).toEqual(["ctrl+arrowleft"]);
    expect(byId.panRight.defaultBindings).toEqual(["ctrl+arrowright"]);
    expect(byId.panUp.defaultBindings).toEqual(["ctrl+arrowup"]);
    expect(byId.panDown.defaultBindings).toEqual(["ctrl+arrowdown"]);
    expect(byId.panLeftLarge.defaultBindings).toEqual(["shift+arrowleft"]);
    expect(byId.panRightLarge.defaultBindings).toEqual(["shift+arrowright"]);
    expect(byId.panUpLarge.defaultBindings).toEqual(["shift+arrowup"]);
    expect(byId.panDownLarge.defaultBindings).toEqual(["shift+arrowdown"]);
  });
});

describe("normalizeKey", () => {
  it("lowercases and aliases keys", () => {
    expect(normalizeKey("Space")).toBe("space");
    expect(normalizeKey(" ")).toBe("space");
    expect(normalizeKey("Escape")).toBe("escape");
    expect(normalizeKey("Delete")).toBe("delete");
    expect(normalizeKey("ArrowLeft")).toBe("arrowleft");
    expect(normalizeKey("F11")).toBe("f11");
  });

  it("returns null for empty input", () => {
    expect(normalizeKey("")).toBeNull();
    expect(normalizeKey("   ")).toBeNull();
    expect(normalizeKey(null)).toBeNull();
    expect(normalizeKey(undefined)).toBeNull();
  });
});

describe("parseBinding", () => {
  it("parses simple keys", () => {
    expect(parseBinding("F11")).toEqual({ ctrl: false, meta: false, shift: false, alt: false, key: "f11" });
    expect(parseBinding("0")).toEqual({ ctrl: false, meta: false, shift: false, alt: false, key: "0" });
    expect(parseBinding("space")).toEqual({ ctrl: false, meta: false, shift: false, alt: false, key: "space" });
    expect(parseBinding("arrowleft")).toEqual({ ctrl: false, meta: false, shift: false, alt: false, key: "arrowleft" });
  });

  it("parses modifier combinations", () => {
    expect(parseBinding("ctrl+shift+f")).toEqual({ ctrl: true, meta: false, shift: true, alt: false, key: "f" });
    expect(parseBinding("ctrl+o")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "o" });
    expect(parseBinding("ctrl+alt+x")).toEqual({ ctrl: true, meta: false, shift: false, alt: true, key: "x" });
    expect(parseBinding("shift+space")).toEqual({ ctrl: false, meta: false, shift: true, alt: false, key: "space" });
  });

  it("parses cmd/meta/super as the meta modifier — distinct from ctrl (PT-38)", () => {
    expect(parseBinding("cmd+f")).toEqual({ ctrl: false, meta: true, shift: false, alt: false, key: "f" });
    expect(parseBinding("meta+f")).toEqual({ ctrl: false, meta: true, shift: false, alt: false, key: "f" });
    expect(parseBinding("super+f")).toEqual({ ctrl: false, meta: true, shift: false, alt: false, key: "f" });
    expect(parseBinding("command+f")).toEqual({ ctrl: false, meta: true, shift: false, alt: false, key: "f" });
  });

  it("keeps ctrl and meta as distinct modifiers", () => {
    expect(parseBinding("ctrl+meta+a")).toEqual({ ctrl: true, meta: true, shift: false, alt: false, key: "a" });
    expect(normalizeBinding("meta+ctrl+a")).toBe("ctrl+meta+a"); // canonical order: ctrl before meta
  });

  it("handles the '+' key", () => {
    expect(parseBinding("ctrl++")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "+" });
    expect(parseBinding("+")).toEqual({ ctrl: false, meta: false, shift: false, alt: false, key: "+" });
    expect(parseBinding("ctrl+plus")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "+" });
  });

  it("handles the comma key and aliases", () => {
    expect(parseBinding("ctrl+,")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "," });
    expect(parseBinding("ctrl+comma")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "," });
  });

  it("rejects invalid bindings", () => {
    expect(parseBinding("")).toBeNull();
    expect(parseBinding("   ")).toBeNull();
    expect(parseBinding(null)).toBeNull();
    expect(parseBinding("ctrl+")).toBeNull();
    expect(parseBinding("nonsense+f")).toBeNull();
    expect(parseBinding("ctrl+control")).toBeNull();
    expect(parseBinding("ctrl+unknownkeyname")).toBeNull();
    expect(parseBinding("ctrl+shift+shift+f")).toEqual({ ctrl: true, meta: false, shift: true, alt: false, key: "f" });
  });
});

describe("normalizeBinding / formatBinding", () => {
  it("normalizes to canonical form", () => {
    expect(normalizeBinding("CTRL+SHIFT+F")).toBe("ctrl+shift+f");
    expect(normalizeBinding("f11")).toBe("f11");
    expect(normalizeBinding("ctrl+plus")).toBe("ctrl++");
    expect(normalizeBinding("CMD+f")).toBe("meta+f");
    expect(normalizeBinding("meta+ctrl+a")).toBe("ctrl+meta+a");
  });

  it("returns null for invalid bindings", () => {
    expect(normalizeBinding("ctrl+bogus")).toBeNull();
    expect(normalizeBinding("")).toBeNull();
  });

  it("formats a parsed binding", () => {
    expect(formatBinding({ ctrl: true, meta: false, shift: true, alt: false, key: "f" })).toBe("ctrl+shift+f");
    expect(formatBinding({ ctrl: false, meta: true, shift: false, alt: false, key: "o" })).toBe("meta+o");
  });
});

describe("formatBindingForDisplay", () => {
  it("renders readable labels", () => {
    expect(formatBindingForDisplay("ctrl+shift+f")).toBe("Ctrl+Shift+F");
    expect(formatBindingForDisplay("space")).toBe("Space");
    expect(formatBindingForDisplay("arrowleft")).toBe("←");
    expect(formatBindingForDisplay("f11")).toBe("F11");
    expect(formatBindingForDisplay("ctrl+,")).toBe("Ctrl+,");
    expect(formatBindingForDisplay("0")).toBe("0");
  });

  it("displays meta as Cmd on macOS and Super elsewhere (PT-38)", () => {
    expect(formatBindingForDisplay("meta+o", "macos")).toBe("Cmd+O");
    expect(formatBindingForDisplay("meta+o", "linux")).toBe("Super+O");
    expect(formatBindingForDisplay("meta+o")).toBe("Super+O"); // no platform → non-macOS
    expect(formatBindingForDisplay("ctrl+o", "macos")).toBe("Ctrl+O");
    expect(formatBindingForDisplay("meta+ctrl+a", "macos")).toBe("Ctrl+Cmd+A"); // canonical order: Ctrl before Cmd
  });
});

describe("matchesEvent", () => {
  it("matches simple keys", () => {
    expect(matchesEvent("0", evt("0"))).toBe(true);
    expect(matchesEvent("space", evt(" "))).toBe(true);
    expect(matchesEvent("arrowleft", evt("ArrowLeft"))).toBe(true);
  });

  it("requires the exact modifier set", () => {
    expect(matchesEvent("ctrl+o", evt("o", { ctrlKey: true }))).toBe(true);
    expect(matchesEvent("ctrl+o", evt("o"))).toBe(false);
    expect(matchesEvent("ctrl+o", evt("o", { ctrlKey: true, shiftKey: true }))).toBe(false);
  });

  it("keeps the legacy fold off macOS: ctrl matches the meta key", () => {
    expect(matchesEvent("ctrl+o", evt("o", { metaKey: true }))).toBe(true);
    expect(matchesEvent("ctrl+o", evt("o", { metaKey: true }), "linux")).toBe(true);
  });

  it("matches a meta binding on the meta key off macOS", () => {
    expect(matchesEvent("meta+o", evt("o", { metaKey: true }), "linux")).toBe(true);
    expect(matchesEvent("meta+o", evt("o", { metaKey: true }))).toBe(true); // no platform → non-macOS
    expect(matchesEvent("meta+o", evt("o", { ctrlKey: true }), "linux")).toBe(false);
    expect(matchesEvent("meta+o", evt("o"), "linux")).toBe(false);
  });

  it("matches shift-modified keys", () => {
    expect(matchesEvent("shift+space", evt(" ", { shiftKey: true }))).toBe(true);
    expect(matchesEvent("space", evt(" ", { shiftKey: true }))).toBe(false);
  });

  it("matches the + key", () => {
    expect(matchesEvent("ctrl++", evt("+", { ctrlKey: true, code: "Equal" }))).toBe(true);
  });

  it("matches symbol keys regardless of the shift state", () => {
    // "+", "." and "," are produced by shifted keypresses (Shift+=,
    // Shift+;, Shift+,) — the symbol is the shifted state itself.
    expect(matchesEvent("+", evt("+", { shiftKey: true, code: "Equal" }))).toBe(true);
    expect(matchesEvent(".", evt(".", { shiftKey: true, code: "Period" }))).toBe(true);
    expect(matchesEvent(",", evt(",", { shiftKey: true, code: "Comma" }))).toBe(true);
  });

  it("keeps the strict shift rule for letters and digits", () => {
    expect(matchesEvent("a", evt("a", { shiftKey: true }))).toBe(false);
    expect(matchesEvent("0", evt("0", { shiftKey: true }))).toBe(false);
    expect(matchesEvent("shift+a", evt("a", { shiftKey: true }))).toBe(true);
  });
});

describe("matchesEvent — macOS exact modifiers (PT-38)", () => {
  it("matches ctrl only on the Ctrl key", () => {
    expect(matchesEvent("ctrl+o", evt("o", { ctrlKey: true }), "macos")).toBe(true);
    expect(matchesEvent("ctrl+o", evt("o", { metaKey: true }), "macos")).toBe(false);
    expect(matchesEvent("ctrl+o", evt("o"), "macos")).toBe(false);
  });

  it("matches meta only on the Cmd key", () => {
    expect(matchesEvent("meta+o", evt("o", { metaKey: true }), "macos")).toBe(true);
    expect(matchesEvent("meta+o", evt("o", { ctrlKey: true }), "macos")).toBe(false);
    expect(matchesEvent("meta+o", evt("o"), "macos")).toBe(false);
  });

  it("requires both modifiers when both are bound", () => {
    expect(matchesEvent("meta+ctrl+a", evt("a", { ctrlKey: true, metaKey: true }), "macos")).toBe(true);
    expect(matchesEvent("meta+ctrl+a", evt("a", { metaKey: true }), "macos")).toBe(false);
    expect(matchesEvent("meta+ctrl+a", evt("a", { ctrlKey: true }), "macos")).toBe(false);
  });

  it("keeps the exact-modifier rule for keys without modifiers", () => {
    expect(matchesEvent("f", evt("f"), "macos")).toBe(true);
    expect(matchesEvent("f", evt("f", { metaKey: true }), "macos")).toBe(false);
  });
});

describe("bindingFromEvent", () => {
  it("builds a canonical binding from an event", () => {
    expect(bindingFromEvent(evt("f", { ctrlKey: true, shiftKey: true }))).toBe("ctrl+shift+f");
    expect(bindingFromEvent(evt(" "))).toBe("space");
    expect(bindingFromEvent(evt("ArrowLeft"))).toBe("arrowleft");
    expect(bindingFromEvent(evt("o", { metaKey: true }))).toBe("ctrl+o");
  });

  it("returns null for modifier-only keys", () => {
    expect(bindingFromEvent(evt("Control"))).toBeNull();
    expect(bindingFromEvent(evt("Shift"))).toBeNull();
  });
});

describe("bindingFromEvent — macOS distinct modifiers (PT-38)", () => {
  it("records Cmd as meta and Ctrl as ctrl", () => {
    expect(bindingFromEvent(evt("o", { metaKey: true }), "macos")).toBe("meta+o");
    expect(bindingFromEvent(evt("o", { ctrlKey: true }), "macos")).toBe("ctrl+o");
  });

  it("records Cmd+Ctrl+A as ctrl+meta+a — the reported bug (PT-38)", () => {
    expect(bindingFromEvent(evt("a", { ctrlKey: true, metaKey: true }), "macos")).toBe("ctrl+meta+a");
  });

  it("keeps the legacy fold off macOS", () => {
    expect(bindingFromEvent(evt("o", { metaKey: true }), "linux")).toBe("ctrl+o");
    expect(bindingFromEvent(evt("a", { ctrlKey: true, metaKey: true }), "linux")).toBe("ctrl+a");
  });
});

describe("defaultShortcuts / defaultBindingsFor", () => {
  it("returns a binding list for every command", () => {
    const map = defaultShortcuts();
    for (const id of COMMAND_IDS) {
      expect(Array.isArray(map[id])).toBe(true);
      expect(map[id].length).toBeGreaterThan(0);
    }
  });

  it("documents the sensible defaults", () => {
    expect(defaultBindingsFor("prev")).toEqual(["arrowleft", "arrowup"]);
    expect(defaultBindingsFor("next")).toEqual(["arrowright", "arrowdown"]);
    expect(defaultBindingsFor("zoomIn")).toEqual(["+", "ctrl+="]);
    expect(defaultBindingsFor("zoomOut")).toEqual(["-", "ctrl+-"]);
    expect(defaultBindingsFor("zoomFit")).toEqual(["0"]);
    expect(defaultBindingsFor("zoomOriginal")).toEqual(["9"]);
    expect(defaultBindingsFor("toggleZoomLevel")).toEqual(["."]);
    expect(defaultBindingsFor("toggleFullscreen")).toEqual(["f", "ctrl+f"]);
    expect(defaultBindingsFor("toggleSlideshow")).toEqual(["s", "ctrl+s", "space"]);
    expect(defaultBindingsFor("toggleThumbnails")).toEqual(["t", "ctrl+t"]);
    expect(defaultBindingsFor("openImport")).toEqual(["ctrl+o"]);
    expect(defaultBindingsFor("openImportFolder")).toEqual(["ctrl+shift+o"]);
    expect(defaultBindingsFor("settings")).toEqual(["ctrl+comma"]);
    expect(defaultBindingsFor("unloadImages")).toEqual(["ctrl+backspace"]);
    expect(defaultBindingsFor("quit")).toEqual(["ctrl+q"]);
  });

  it("applies the macOS defaults — Cmd, not Ctrl (PT-38)", () => {
    expect(defaultBindingsFor("openImport", "macos")).toEqual(["meta+o"]);
    expect(defaultBindingsFor("openImportFolder", "macos")).toEqual(["meta+shift+o"]);
    expect(defaultBindingsFor("settings", "macos")).toEqual(["meta+comma"]);
    expect(defaultBindingsFor("quit", "macos")).toEqual(["meta+q"]);
    expect(defaultBindingsFor("toggleFullscreen", "macos")).toEqual(["f", "meta+f"]);
    expect(defaultBindingsFor("zoomIn", "macos")).toEqual(["+", "meta+="]);
    expect(defaultBindingsFor("panLeft", "macos")).toEqual(["meta+arrowleft"]);
    expect(defaultBindingsFor("prev", "macos")).toEqual(["arrowleft", "arrowup"]); // no modifier — unchanged
  });

  it("keeps the canonical defaults off macOS", () => {
    expect(defaultBindingsFor("openImport", "linux")).toEqual(["ctrl+o"]);
    expect(defaultBindingsFor("openImport", undefined)).toEqual(["ctrl+o"]);
  });
});

describe("platformDefaultBindings (PT-38)", () => {
  it("rewrites the ctrl token to meta on macOS only", () => {
    expect(platformDefaultBindings(["ctrl+o", "f"], "macos")).toEqual(["meta+o", "f"]);
    expect(platformDefaultBindings(["ctrl+shift+o"], "macos")).toEqual(["meta+shift+o"]);
    expect(platformDefaultBindings(["ctrl+o", "f"], "linux")).toEqual(["ctrl+o", "f"]);
    expect(platformDefaultBindings(["ctrl+o", "f"])).toEqual(["ctrl+o", "f"]);
  });

  it("does not mutate the input", () => {
    const input = ["ctrl+o"];
    platformDefaultBindings(input, "macos");
    expect(input).toEqual(["ctrl+o"]);
  });
});

describe("mergeShortcuts", () => {
  it("returns defaults for garbage input", () => {
    expect(mergeShortcuts()).toEqual(defaultShortcuts());
    expect(mergeShortcuts(null)).toEqual(defaultShortcuts());
    expect(mergeShortcuts("junk")).toEqual(defaultShortcuts());
    expect(mergeShortcuts({})).toEqual(defaultShortcuts());
  });

  it("normalizes and dedupes bindings", () => {
    const merged = mergeShortcuts({
      prev: ["CTRL+SHIFT+F", "ctrl+shift+f", "arrowleft"],
    });
    expect(merged.prev).toEqual(["ctrl+shift+f", "arrowleft"]);
  });

  it("drops invalid bindings but keeps valid ones", () => {
    const merged = mergeShortcuts({
      prev: ["bogus+binding", "arrowleft"],
    });
    expect(merged.prev).toEqual(["arrowleft"]);
  });

  it("keeps an explicitly empty list as unbound", () => {
    const merged = mergeShortcuts({ prev: [] });
    expect(merged.prev).toEqual([]);
  });

  it("ignores unknown commands", () => {
    const merged = mergeShortcuts({ bogusCommand: ["f"] });
    expect(merged.bogusCommand).toBeUndefined();
  });

  it("defaults commands missing from the map", () => {
    const merged = mergeShortcuts({ zoomIn: ["ctrl+plus"] });
    expect(merged.zoomIn).toEqual(["ctrl++"]);
    expect(merged.prev).toEqual(["arrowleft", "arrowup"]);
  });

  it("fills missing commands with platform defaults (PT-38)", () => {
    const merged = mergeShortcuts({}, "macos");
    expect(merged.openImport).toEqual(["meta+o"]);
    expect(merged.prev).toEqual(["arrowleft", "arrowup"]);
    expect(mergeShortcuts({}, "linux").openImport).toEqual(["ctrl+o"]);
  });

  it("keeps saved bindings literally on macOS — no migration (PT-38, N1)", () => {
    // A v0.2.0-saved "ctrl+o" means physical Ctrl+O on macOS after PT-38;
    // the recovery path is "Reset all to defaults" (platform defaults).
    const merged = mergeShortcuts({ openImport: ["ctrl+o"] }, "macos");
    expect(merged.openImport).toEqual(["ctrl+o"]);
  });
});

describe("findCommand", () => {
  it("finds the command matching the event", () => {
    const bindings = mergeShortcuts({});
    expect(findCommand(bindings, evt("ArrowLeft"))).toBe("prev");
    expect(findCommand(bindings, evt("ArrowRight"))).toBe("next");
    expect(findCommand(bindings, evt("0"))).toBe("zoomFit");
    expect(findCommand(bindings, evt("."))).toBe("toggleZoomLevel");
    expect(findCommand(bindings, evt(" "))).toBe("toggleSlideshow");
    expect(findCommand(bindings, evt("o", { ctrlKey: true }))).toBe("openImport");
  });

  it("matches via cmd (metaKey) as the primary modifier", () => {
    const bindings = mergeShortcuts({});
    expect(findCommand(bindings, evt("o", { metaKey: true }))).toBe("openImport");
  });

  it("matches the macOS defaults on Cmd only (PT-38)", () => {
    const bindings = mergeShortcuts({}, "macos");
    expect(findCommand(bindings, evt("o", { metaKey: true }), "macos")).toBe("openImport");
    expect(findCommand(bindings, evt("o", { ctrlKey: true }), "macos")).toBeNull();
  });

  it("returns null for unbound keys", () => {
    const bindings = mergeShortcuts({});
    expect(findCommand(bindings, evt("z"))).toBeNull();
    expect(findCommand(bindings, evt("F12"))).toBeNull();
  });

  it("respects custom bindings", () => {
    const bindings = mergeShortcuts({ prev: ["ctrl+p"] });
    expect(findCommand(bindings, evt("ArrowLeft"))).toBeNull();
    expect(findCommand(bindings, evt("p", { ctrlKey: true }))).toBe("prev");
  });

  it("returns null for a command that is unbound", () => {
    const bindings = mergeShortcuts({ next: [] });
    expect(findCommand(bindings, evt("ArrowRight"))).toBeNull();
  });
});

describe("findConflicts", () => {
  it("detects shared bindings", () => {
    const bindings = mergeShortcuts({
      prev: ["ctrl+shift+f"],
      toggleFullscreen: ["ctrl+shift+f"],
    });
    const conflicts = findConflicts(bindings);
    expect(conflicts.length).toBe(1);
    expect(conflicts[0].binding).toBe("ctrl+shift+f");
    expect(conflicts[0].commands).toContain("prev");
    expect(conflicts[0].commands).toContain("toggleFullscreen");
  });

  it("finds multiple conflicts", () => {
    const bindings = mergeShortcuts({
      prev: ["a"],
      next: ["a"],
      first: ["b"],
      last: ["b"],
    });
    const conflicts = findConflicts(bindings);
    expect(conflicts.length).toBe(2);
  });

  it("returns no conflicts for the defaults", () => {
    expect(findConflicts(mergeShortcuts({}))).toEqual([]);
  });

  it("ignores empty (unbound) commands", () => {
    const bindings = mergeShortcuts({ prev: [], next: [] });
    expect(findConflicts(bindings)).toEqual([]);
  });

  it("detects conflicts between meta bindings like any other (PT-38)", () => {
    const bindings = mergeShortcuts({ prev: ["meta+p"], toggleFullscreen: ["meta+p"] }, "macos");
    const conflicts = findConflicts(bindings);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].binding).toBe("meta+p");
  });
});

describe("commandsUsingBinding", () => {
  it("lists the commands using a binding", () => {
    const bindings = mergeShortcuts({ prev: ["ctrl+shift+f"], toggleFullscreen: ["ctrl+shift+f"] });
    expect(commandsUsingBinding(bindings, "ctrl+shift+f").sort()).toEqual(["prev", "toggleFullscreen"]);
  });
});

describe("reset-to-defaults", () => {
  it("resets a single command", () => {
    const bindings = mergeShortcuts({ prev: ["ctrl+p"] });
    const reset = resetCommandToDefaults(bindings, "prev");
    expect(reset.prev).toEqual(["arrowleft", "arrowup"]);
    // Other commands unchanged.
    expect(reset.next).toEqual(["arrowright", "arrowdown"]);
  });

  it("resets everything", () => {
    const bindings = mergeShortcuts({ prev: ["ctrl+p"], next: ["x"] });
    expect(resetAllToDefaults()).toEqual(defaultShortcuts());
    const reset = resetAllToDefaults();
    expect(reset.prev).toEqual(["arrowleft", "arrowup"]);
    expect(reset.next).toEqual(["arrowright", "arrowdown"]);
  });

  it("resets to platform defaults (PT-38)", () => {
    expect(resetAllToDefaults("macos").openImport).toEqual(["meta+o"]);
    expect(resetAllToDefaults("linux").openImport).toEqual(["ctrl+o"]);
    const bindings = mergeShortcuts({ openImport: ["ctrl+j"] }, "macos");
    expect(resetCommandToDefaults(bindings, "openImport", "macos").openImport).toEqual(["meta+o"]);
  });
});

describe("physical codes (event.code) — top row vs numpad", () => {
  it("captures numpad keys as distinct bindings", () => {
    expect(bindingFromEvent(evt("1", { code: "Numpad1" }))).toBe("numpad1");
    expect(bindingFromEvent(evt("Enter", { code: "NumpadEnter" }))).toBe("numpadenter");
    expect(bindingFromEvent(evt("+", { code: "NumpadAdd" }))).toBe("numpadadd");
    expect(bindingFromEvent(evt(".", { code: "NumpadDecimal" }))).toBe("numpaddecimal");
  });

  it("captures top-row keys as the bare single character", () => {
    expect(bindingFromEvent(evt("1"))).toBe("1"); // code Digit1 (derived)
    expect(bindingFromEvent(evt("f", { code: "KeyF" }))).toBe("f");
  });

  it("keeps the top row and numpad distinct, both ways", () => {
    // Top-row binding must NOT fire on the numpad…
    expect(matchesEvent("1", evt("1", { code: "Numpad1" }))).toBe(false);
    // …and a numpad binding must NOT fire on the top row.
    expect(matchesEvent("numpad1", evt("1"))).toBe(false); // code Digit1 (derived)
  });

  it("matches numpad bindings on their own key", () => {
    expect(matchesEvent("numpad1", evt("1", { code: "Numpad1" }))).toBe(true);
    expect(matchesEvent("numpadenter", evt("Enter", { code: "NumpadEnter" }))).toBe(true);
    expect(matchesEvent("numpadadd", evt("+", { code: "NumpadAdd" }))).toBe(true);
    expect(matchesEvent("numpad1", evt("5", { code: "Numpad1" }))).toBe(true); // produced char irrelevant
  });

  it("rejects a top-row symbol binding for a numpad press producing the same char", () => {
    // "+" is Shift+= on the top row — it must not fire for NumpadAdd.
    expect(matchesEvent("+", evt("+", { code: "NumpadAdd" }))).toBe(false);
    expect(matchesEvent("+", evt("+", { code: "Equal" }))).toBe(true);
  });

  it("distinguishes numpad Enter from top-row Enter", () => {
    expect(matchesEvent("enter", evt("Enter", { code: "NumpadEnter" }))).toBe(false);
    expect(matchesEvent("enter", evt("Enter"))).toBe(true); // code Enter (derived)
    expect(matchesEvent("numpadenter", evt("Enter"))).toBe(false); // code Enter (derived)
  });

  it("displays numpad tokens with a Num prefix, top row as the character only", () => {
    expect(formatBindingForDisplay("numpad1")).toBe("Num 1");
    expect(formatBindingForDisplay("numpadadd")).toBe("Num +");
    expect(formatBindingForDisplay("numpaddecimal")).toBe("Num .");
    expect(formatBindingForDisplay("numpadenter")).toBe("Num Enter");
    expect(formatBindingForDisplay({ ctrl: true, meta: false, shift: false, alt: false, key: "numpad1" })).toBe("Ctrl+Num 1");
    expect(formatBindingForDisplay("1")).toBe("1");
    expect(formatBindingForDisplay("+")).toBe("+");
  });

  it("parses numpad tokens as canonical strings", () => {
    expect(normalizeBinding("numpad1")).toBe("numpad1");
    expect(parseBinding("ctrl+numpadadd")).toEqual({ ctrl: true, meta: false, shift: false, alt: false, key: "numpadadd" });
    expect(normalizeBinding("ctrl+shift+numpadenter")).toBe("ctrl+shift+numpadenter");
  });

  it("keeps no default binding on a numpad key", () => {
    const map = defaultShortcuts();
    for (const id of COMMAND_IDS) {
      for (const binding of map[id]) {
        expect(binding.startsWith("numpad") || binding.includes("+numpad")).toBe(false);
      }
    }
  });

  it("detects conflicts between numpad bindings like any other binding", () => {
    const merged = mergeShortcuts({ prev: ["numpad1"], next: ["numpad1"] });
    const conflicts = findConflicts(merged);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].binding).toBe("numpad1");
    expect(conflicts[0].commands.sort()).toEqual(["next", "prev"]);
  });
});

describe("letter identity — produced character, not the US code letter (PT-53)", () => {
  // QWERTZ (German/Swiss): the Y/Z positions are swapped vs the US layout
  // naming — the key labeled "Z" has code KeyY, the key labeled "Y" has code
  // KeyZ. event.code names the physical position; event.key is what the
  // user's layout produces. The token must be the keycap the user pressed.

  it("records the produced letter when the code and the character disagree (QWERTZ)", () => {
    expect(bindingFromEvent(evt("z", { code: "KeyY", ctrlKey: true }))).toBe("ctrl+z");
    expect(bindingFromEvent(evt("y", { code: "KeyZ", ctrlKey: true }))).toBe("ctrl+y");
  });

  it("displays the letter the user pressed, not the US code letter", () => {
    expect(formatBindingForDisplay(bindingFromEvent(evt("z", { code: "KeyY", ctrlKey: true })))).toBe("Ctrl+Z");
    expect(formatBindingForDisplay(bindingFromEvent(evt("y", { code: "KeyZ", ctrlKey: true })))).toBe("Ctrl+Y");
  });

  it("matches a letter binding on the key producing it, not on the swapped key", () => {
    // The QWERTZ key labeled Z (code KeyY, produces "z") fires "ctrl+z"…
    expect(matchesEvent("ctrl+z", evt("z", { code: "KeyY", ctrlKey: true }))).toBe(true);
    // …and the key labeled Y (code KeyZ, produces "y") does NOT — no
    // double-fire across the swapped pair.
    expect(matchesEvent("ctrl+z", evt("y", { code: "KeyZ", ctrlKey: true }))).toBe(false);
    expect(matchesEvent("ctrl+y", evt("y", { code: "KeyZ", ctrlKey: true }))).toBe(true);
    expect(matchesEvent("ctrl+y", evt("z", { code: "KeyY", ctrlKey: true }))).toBe(false);
  });

  it("covers other swapped layouts (AZERTY A/Q)", () => {
    expect(bindingFromEvent(evt("a", { code: "KeyQ" }))).toBe("a");
    expect(matchesEvent("a", evt("a", { code: "KeyQ" }))).toBe(true);
    expect(matchesEvent("a", evt("q", { code: "KeyA" }))).toBe(false);
  });

  it("falls back to the code letter when the produced key is not a plain letter", () => {
    // Some webviews deliver a control character for Ctrl+letter combos (e.g.
    // Ctrl+I → "\t") — the code letter keeps the binding recordable.
    expect(bindingFromEvent(evt("\t", { code: "KeyI", ctrlKey: true }))).toBe("ctrl+i");
    // The binding fires when the key later produces the plain letter, and
    // still matches the control-character delivery itself (code fallback).
    expect(matchesEvent("ctrl+i", evt("i", { code: "KeyI", ctrlKey: true }))).toBe(true);
    expect(matchesEvent("ctrl+i", evt("\t", { code: "KeyI", ctrlKey: true }))).toBe(true);
  });

  it("keeps the numpad guard for letter tokens", () => {
    // Numpads never produce letters, but the produced-character path must
    // not widen to a Numpad code either.
    expect(matchesEvent("z", evt("z", { code: "NumpadEnter" }))).toBe(false);
  });

  it("keeps umlauts on the produced-character path (regression guard)", () => {
    // German ö sits on the US Semicolon position — it already recorded the
    // produced character and must be unchanged.
    expect(bindingFromEvent(evt("ö", { code: "Semicolon" }))).toBe("ö");
    expect(formatBindingForDisplay("ö")).toBe("Ö");
  });

  it("keeps shift recorded for shifted letters on swapped codes", () => {
    expect(bindingFromEvent(evt("Z", { code: "KeyY", shiftKey: true }))).toBe("shift+z");
    expect(matchesEvent("shift+z", evt("Z", { code: "KeyY", shiftKey: true }))).toBe(true);
    expect(matchesEvent("z", evt("Z", { code: "KeyY", shiftKey: true }))).toBe(false);
  });

  // The same identity applies to every script — the app is used worldwide,
  // and the US code letter is never the right display for a non-Latin key.

  it("records letters of any script by the produced character (Russian)", () => {
    // Russian layout: the key labeled "Ф" sits on the US KeyA position.
    expect(bindingFromEvent(evt("ф", { code: "KeyA", ctrlKey: true }))).toBe("ctrl+ф");
    expect(formatBindingForDisplay("ctrl+ф")).toBe("Ctrl+Ф");
  });

  it("matches a non-Latin letter binding on its own key only", () => {
    expect(matchesEvent("ctrl+ф", evt("ф", { code: "KeyA", ctrlKey: true }))).toBe(true);
    // The neighbouring key (Ц on code KeyW) must not fire it.
    expect(matchesEvent("ctrl+ф", evt("ц", { code: "KeyW", ctrlKey: true }))).toBe(false);
  });

  it("keeps the shift distinction for non-Latin letters", () => {
    // Shift+Ф produces "Ф" → normalized "ф" + the shift flag, like Latin.
    expect(bindingFromEvent(evt("Ф", { code: "KeyA", shiftKey: true }))).toBe("shift+ф");
    expect(matchesEvent("shift+ф", evt("Ф", { code: "KeyA", shiftKey: true }))).toBe(true);
    expect(matchesEvent("ф", evt("Ф", { code: "KeyA", shiftKey: true }))).toBe(false);
    expect(matchesEvent("shift+ф", evt("ф", { code: "KeyA" }))).toBe(false);
  });

  it("records a letter produced at a non-letter key position (Russian ё on Backquote)", () => {
    expect(bindingFromEvent(evt("ё", { code: "Backquote" }))).toBe("ё");
    expect(matchesEvent("ё", evt("ё", { code: "Backquote" }))).toBe(true);
    expect(formatBindingForDisplay("ё")).toBe("Ё");
  });

  it("records CJK and Greek letters (any script)", () => {
    expect(bindingFromEvent(evt("あ", { code: "KeyQ" }))).toBe("あ");
    expect(formatBindingForDisplay("あ")).toBe("あ");
    expect(matchesEvent("あ", evt("あ", { code: "KeyQ" }))).toBe(true);
    expect(bindingFromEvent(evt("β", { code: "KeyB", ctrlKey: true }))).toBe("ctrl+β");
    expect(matchesEvent("ctrl+β", evt("β", { code: "KeyB", ctrlKey: true }))).toBe(true);
  });

  it("keeps the legacy no-code path working for non-Latin letters", () => {
    expect(bindingFromEvent(evt("ф", { code: "" }))).toBe("ф");
    expect(matchesEvent("ф", evt("ф", { code: "" }))).toBe(true);
  });

  // The Latin defaults (ctrl+q, ctrl+o, …) must stay usable on layouts that
  // place a non-Latin letter on the US key positions — the code-position
  // fallback. It must NOT double-fire where the layout places a different
  // LATIN letter there (QWERTZ Y/Z, AZERTY Q/A).

  it("keeps the Latin defaults firing on non-Latin layouts (code-position fallback)", () => {
    // Russian: Й sits on KeyQ and produces "й" — the default ctrl+q fires.
    expect(matchesEvent("ctrl+q", evt("й", { code: "KeyQ", ctrlKey: true }))).toBe(true);
    // Greek: σ sits on KeyS and produces "σ" — ctrl+s fires.
    expect(matchesEvent("ctrl+s", evt("σ", { code: "KeyS", ctrlKey: true }))).toBe(true);
    // The strict shift rule still applies to the fallback.
    expect(matchesEvent("ctrl+q", evt("й", { code: "KeyQ", ctrlKey: true, shiftKey: true }))).toBe(false);
  });

  it("never double-fires the code-position fallback across a Latin swap", () => {
    // QWERTZ: the Y keycap has code KeyZ but produces the LATIN letter "y" —
    // a "z" binding must not fire on it via the code position.
    expect(matchesEvent("ctrl+z", evt("y", { code: "KeyZ", ctrlKey: true }))).toBe(false);
    // AZERTY: the Q keycap has code KeyA but produces the LATIN letter "q".
    expect(matchesEvent("ctrl+a", evt("q", { code: "KeyA", ctrlKey: true }))).toBe(false);
  });

  it("applies the fallback only to ASCII Latin tokens", () => {
    // A non-Latin token has no code-position meaning (KeyФ is not a code).
    expect(matchesEvent("ф", evt("й", { code: "KeyQ" }))).toBe(false);
  });
});

describe("capture behavior changes (symbols record no shift state)", () => {
  it("captures Shift+= as the symbol token (not shift++)", () => {
    expect(bindingFromEvent(evt("+", { shiftKey: true, code: "Equal" }))).toBe("+");
  });

  it("captures a shifted digit key as the produced symbol token (not shift+digit)", () => {
    // Shift+2 produces "@" — the produced character defines the symbol.
    expect(bindingFromEvent(evt("@", { shiftKey: true, code: "Digit2" }))).toBe("@");
  });

  it("still records shift for letter captures (physical keys)", () => {
    expect(bindingFromEvent(evt("f", { shiftKey: true }))).toBe("shift+f");
  });
});

describe("legacy fallback (missing event.code — D2 robustness net)", () => {
  it("captures via the produced character when code is missing", () => {
    expect(bindingFromEvent(evt("f", { code: "" }))).toBe("f");
    expect(bindingFromEvent(evt("1", { code: "" }))).toBe("1");
  });

  it("matches via the produced character when code is missing", () => {
    expect(matchesEvent("1", evt("1", { code: "" }))).toBe(true);
    expect(matchesEvent("f", evt("f", { code: "" }))).toBe(true);
  });

  it("cannot distinguish a top-row digit from numpad (legacy behavior — documented)", () => {
    // No code → both produce "1" and match a top-row binding; the physical
    // distinction only exists once code is present.
    expect(matchesEvent("1", evt("1", { code: "" }))).toBe(true);
    expect(matchesEvent("numpad1", evt("1", { code: "" }))).toBe(false); // produced char is not a numpad token
  });
});
