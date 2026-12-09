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
    expect(parseBinding("F11")).toEqual({ ctrl: false, shift: false, alt: false, key: "f11" });
    expect(parseBinding("0")).toEqual({ ctrl: false, shift: false, alt: false, key: "0" });
    expect(parseBinding("space")).toEqual({ ctrl: false, shift: false, alt: false, key: "space" });
    expect(parseBinding("arrowleft")).toEqual({ ctrl: false, shift: false, alt: false, key: "arrowleft" });
  });

  it("parses modifier combinations", () => {
    expect(parseBinding("ctrl+shift+f")).toEqual({ ctrl: true, shift: true, alt: false, key: "f" });
    expect(parseBinding("ctrl+o")).toEqual({ ctrl: true, shift: false, alt: false, key: "o" });
    expect(parseBinding("ctrl+alt+x")).toEqual({ ctrl: true, shift: false, alt: true, key: "x" });
    expect(parseBinding("shift+space")).toEqual({ ctrl: false, shift: true, alt: false, key: "space" });
  });

  it("treats cmd/meta/super as the primary modifier", () => {
    expect(parseBinding("cmd+f")).toEqual({ ctrl: true, shift: false, alt: false, key: "f" });
    expect(parseBinding("meta+f")).toEqual({ ctrl: true, shift: false, alt: false, key: "f" });
    expect(parseBinding("super+f")).toEqual({ ctrl: true, shift: false, alt: false, key: "f" });
  });

  it("handles the '+' key", () => {
    expect(parseBinding("ctrl++")).toEqual({ ctrl: true, shift: false, alt: false, key: "+" });
    expect(parseBinding("+")).toEqual({ ctrl: false, shift: false, alt: false, key: "+" });
    expect(parseBinding("ctrl+plus")).toEqual({ ctrl: true, shift: false, alt: false, key: "+" });
  });

  it("handles the comma key and aliases", () => {
    expect(parseBinding("ctrl+,")).toEqual({ ctrl: true, shift: false, alt: false, key: "," });
    expect(parseBinding("ctrl+comma")).toEqual({ ctrl: true, shift: false, alt: false, key: "," });
  });

  it("rejects invalid bindings", () => {
    expect(parseBinding("")).toBeNull();
    expect(parseBinding("   ")).toBeNull();
    expect(parseBinding(null)).toBeNull();
    expect(parseBinding("ctrl+")).toBeNull();
    expect(parseBinding("nonsense+f")).toBeNull();
    expect(parseBinding("ctrl+control")).toBeNull();
    expect(parseBinding("ctrl+unknownkeyname")).toBeNull();
    expect(parseBinding("ctrl+shift+shift+f")).toEqual({ ctrl: true, shift: true, alt: false, key: "f" });
  });
});

describe("normalizeBinding / formatBinding", () => {
  it("normalizes to canonical form", () => {
    expect(normalizeBinding("CTRL+SHIFT+F")).toBe("ctrl+shift+f");
    expect(normalizeBinding("f11")).toBe("f11");
    expect(normalizeBinding("ctrl+plus")).toBe("ctrl++");
  });

  it("returns null for invalid bindings", () => {
    expect(normalizeBinding("ctrl+bogus")).toBeNull();
    expect(normalizeBinding("")).toBeNull();
  });

  it("formats a parsed binding", () => {
    expect(formatBinding({ ctrl: true, shift: true, alt: false, key: "f" })).toBe("ctrl+shift+f");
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

  it("matches cmd/meta as the primary modifier", () => {
    expect(matchesEvent("ctrl+o", evt("o", { metaKey: true }))).toBe(true);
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
    expect(formatBindingForDisplay({ ctrl: true, shift: false, alt: false, key: "numpad1" })).toBe("Ctrl+Num 1");
    expect(formatBindingForDisplay("1")).toBe("1");
    expect(formatBindingForDisplay("+")).toBe("+");
  });

  it("parses numpad tokens as canonical strings", () => {
    expect(normalizeBinding("numpad1")).toBe("numpad1");
    expect(parseBinding("ctrl+numpadadd")).toEqual({ ctrl: true, shift: false, alt: false, key: "numpadadd" });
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
