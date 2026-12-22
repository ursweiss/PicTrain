import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  DEFAULT_SETTINGS,
  mergeSettings,
  applyTheme,
  THEME_CYCLE,
  cycleTheme,
  themeIcon,
  themeName,
  themeButtonLabel,
  SLIDESHOW_TRANSITIONS,
  transitionLabel,
  ageToDisplay,
  sizeToDisplay,
  ageFromDisplay,
  sizeFromDisplay,
} from "./settings.js";

describe("DEFAULT_SETTINGS", () => {
  it("documents the MVP defaults", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.highlightColor).toBe("#d97706");
    expect(DEFAULT_SETTINGS.mouseWheelFunction).toBe("next-previous");
    expect(DEFAULT_SETTINGS.holdNavigation).toBe("load");
    expect(DEFAULT_SETTINGS.restoreWindowSizePosition).toBe(true);
    expect(DEFAULT_SETTINGS.hideOverlayAfterSeconds).toBe(2);
    expect(DEFAULT_SETTINGS.holdOverlayWhileHovered).toBe(true);
    expect(DEFAULT_SETTINGS.slideshow).toEqual({
      interval: 5,
      transition: "simple",
      transitionDuration: 0.5,
      order: "sequential",
      repeat: "once",
    });
    expect(DEFAULT_SETTINGS.folderHandling).toEqual({ expandMode: "never", replace: true });
    expect(DEFAULT_SETTINGS.cachePolicy).toEqual({
      mode: "limited",
      thumbnails: { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 },
      // Full-size HEIC transcode cache (PT-23) — same default limits.
      full: { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 },
    });
  });
});

describe("holdNavigation validation (PT-26)", () => {
  it("defaults to 'load' and keeps valid values, falling back for invalid ones", () => {
    expect(mergeSettings().holdNavigation).toBe("load");
    expect(mergeSettings({ holdNavigation: "skip" }).holdNavigation).toBe("skip");
    expect(mergeSettings({ holdNavigation: "load" }).holdNavigation).toBe("load");
    expect(mergeSettings({ holdNavigation: "turbo" }).holdNavigation).toBe("load");
    expect(mergeSettings({ holdNavigation: 42 }).holdNavigation).toBe("load");
  });
});

describe("update settings validation (PT-5)", () => {
  it("defaults to weekly checks, no last check, no macOS acknowledgment", () => {
    expect(DEFAULT_SETTINGS.updateCheckInterval).toBe("weekly");
    expect(DEFAULT_SETTINGS.lastUpdateCheckAt).toBe(null);
    expect(DEFAULT_SETTINGS.macosUpdatesAcknowledged).toBe(false);
    const merged = mergeSettings();
    expect(merged.updateCheckInterval).toBe("weekly");
    expect(merged.lastUpdateCheckAt).toBe(null);
    expect(merged.macosUpdatesAcknowledged).toBe(false);
  });

  it("validates the check interval against the known list", () => {
    expect(mergeSettings({ updateCheckInterval: "off" }).updateCheckInterval).toBe("off");
    expect(mergeSettings({ updateCheckInterval: "daily" }).updateCheckInterval).toBe("daily");
    expect(mergeSettings({ updateCheckInterval: "hourly" }).updateCheckInterval).toBe("weekly");
    expect(mergeSettings({ updateCheckInterval: 42 }).updateCheckInterval).toBe("weekly");
  });

  it("keeps valid timestamps, floors fractions, rejects the rest", () => {
    expect(mergeSettings({ lastUpdateCheckAt: 1734652800000 }).lastUpdateCheckAt).toBe(1734652800000);
    expect(mergeSettings({ lastUpdateCheckAt: 12.7 }).lastUpdateCheckAt).toBe(12);
    expect(mergeSettings({ lastUpdateCheckAt: -5 }).lastUpdateCheckAt).toBe(null);
    expect(mergeSettings({ lastUpdateCheckAt: "banana" }).lastUpdateCheckAt).toBe(null);
    expect(mergeSettings({ lastUpdateCheckAt: null }).lastUpdateCheckAt).toBe(null);
  });

  it("validates the macOS acknowledgment flag", () => {
    expect(mergeSettings({ macosUpdatesAcknowledged: true }).macosUpdatesAcknowledged).toBe(true);
    expect(mergeSettings({ macosUpdatesAcknowledged: "yes" }).macosUpdatesAcknowledged).toBe(false);
  });

  it("defaults to the stable release channel and validates it (PT-54)", () => {
    expect(DEFAULT_SETTINGS.updateChannel).toBe("stable");
    expect(mergeSettings().updateChannel).toBe("stable");
    expect(mergeSettings({ updateChannel: "stable" }).updateChannel).toBe("stable");
    expect(mergeSettings({ updateChannel: "preRelease" }).updateChannel).toBe("preRelease");
    // Unknown values degrade to stable — the same as the interval validation.
    expect(mergeSettings({ updateChannel: "beta" }).updateChannel).toBe("stable");
    expect(mergeSettings({ updateChannel: 42 }).updateChannel).toBe("stable");
    expect(mergeSettings({ updateChannel: null }).updateChannel).toBe("stable");
  });
});

describe("zoomAnchor + pan step validation", () => {
  it("defaults zoomAnchor to mouse and pan steps to the documented values", () => {
    const merged = mergeSettings();
    expect(merged.zoomAnchor).toBe("mouse");
    expect(merged.panStepSmall).toBe(250);
    expect(merged.panStepLarge).toBe(500);
  });

  it("keeps valid values and falls back to the default for invalid ones", () => {
    expect(mergeSettings({ zoomAnchor: "center" }).zoomAnchor).toBe("center");
    expect(mergeSettings({ zoomAnchor: "diagonal" }).zoomAnchor).toBe("mouse");
    expect(mergeSettings({ zoomAnchor: 42 }).zoomAnchor).toBe("mouse");
  });

  it("validates pan steps: bounded integers, invalid values fall back to the default", () => {
    expect(mergeSettings({ panStepSmall: 64 }).panStepSmall).toBe(64);
    expect(mergeSettings({ panStepLarge: 256 }).panStepLarge).toBe(256);
    // Below the minimum / non-numeric → default, never a silent zero.
    expect(mergeSettings({ panStepSmall: 0 }).panStepSmall).toBe(250);
    expect(mergeSettings({ panStepLarge: 5 }).panStepLarge).toBe(500);
    expect(mergeSettings({ panStepSmall: "lots" }).panStepSmall).toBe(250);
    // Above the maximum → clamped, not dropped (range is now 10–2000).
    expect(mergeSettings({ panStepSmall: 99999 }).panStepSmall).toBe(499); // repaired below the default large (500)
    expect(mergeSettings({ panStepLarge: 99999 }).panStepLarge).toBe(2000);
    // Boundary values are kept as-is (small < large is required — see below).
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 2000 }).panStepLarge).toBe(2000);
    // Fractional steps are floored (whole pixels — no half-px jumps).
    expect(mergeSettings({ panStepSmall: 48.9 }).panStepSmall).toBe(48);
  });

  it("keeps small strictly below large: a violating pair is repaired (small clamps below the kept large)", () => {
    // Individually valid but small >= large — the large value is kept and the
    // small step is clamped just below it.
    expect(mergeSettings({ panStepSmall: 600 }).panStepSmall).toBe(499); // default large is 500
    expect(mergeSettings({ panStepSmall: 600 }).panStepLarge).toBe(500);
    // Small clamped to the maximum can still be repaired when large leaves room.
    expect(mergeSettings({ panStepSmall: 2000, panStepLarge: 2500 }).panStepLarge).toBe(2000); // large clamped to the bound
    expect(mergeSettings({ panStepSmall: 2000, panStepLarge: 2500 }).panStepSmall).toBeLessThan(2000);
    // Individually valid AND consistent → untouched, including at the edges.
    expect(mergeSettings({ panStepSmall: 300, panStepLarge: 400 }).panStepSmall).toBe(300);
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 2000 }).panStepSmall).toBe(10);
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 2000 }).panStepLarge).toBe(2000);
  });

  it("falls back to the documented default pair when no valid small step exists under large (large at minimum)", () => {
    // Large sits at the range minimum (10) — nothing smaller than it can be
    // used, so both fields fall back to the documented defaults.
    expect(mergeSettings({ panStepSmall: 250, panStepLarge: 10 }).panStepSmall).toBe(250);
    expect(mergeSettings({ panStepSmall: 250, panStepLarge: 10 }).panStepLarge).toBe(500);
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 10 }).panStepSmall).toBe(250);
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 10 }).panStepLarge).toBe(500);
    // ...but a valid pair at the edges is untouched.
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 2000 }).panStepSmall).toBe(10);
    expect(mergeSettings({ panStepSmall: 10, panStepLarge: 2000 }).panStepLarge).toBe(2000);
  });
});

describe("mouseWheelModifier validation", () => {
  it("defaults to ctrl and keeps valid values", () => {
    expect(mergeSettings().mouseWheelModifier).toBe("ctrl");
    expect(mergeSettings({ mouseWheelModifier: "shift" }).mouseWheelModifier).toBe("shift");
    expect(mergeSettings({ mouseWheelModifier: "alt" }).mouseWheelModifier).toBe("alt");
    expect(mergeSettings({ mouseWheelModifier: "ctrl" }).mouseWheelModifier).toBe("ctrl");
  });

  it("keeps the meta value — Cmd on macOS, offered in the UI there only (PT-38)", () => {
    expect(mergeSettings({ mouseWheelModifier: "meta" }).mouseWheelModifier).toBe("meta");
  });

  it("falls back to the default for invalid values", () => {
    expect(mergeSettings({ mouseWheelModifier: "scrolllock" }).mouseWheelModifier).toBe("ctrl");
    expect(mergeSettings({ mouseWheelModifier: 42 }).mouseWheelModifier).toBe("ctrl");
    expect(mergeSettings({ mouseWheelModifier: "CTRL" }).mouseWheelModifier).toBe("ctrl"); // case-sensitive, like other enums
  });
});

describe("platform-aware shortcut defaults (PT-38)", () => {
  it("fills missing commands with the Cmd-form defaults on macOS", () => {
    const merged = mergeSettings({}, "macos");
    expect(merged.shortcuts.openImport).toEqual(["meta+o"]);
    expect(merged.shortcuts.openImportFolder).toEqual(["meta+shift+o"]);
    expect(merged.shortcuts.quit).toEqual(["meta+q"]);
    expect(merged.shortcuts.prev).toEqual(["arrowleft", "arrowup"]); // no modifier — unchanged
  });

  it("keeps the Ctrl-form defaults off macOS", () => {
    expect(mergeSettings({}, "linux").shortcuts.openImport).toEqual(["ctrl+o"]);
    expect(mergeSettings({}).shortcuts.openImport).toEqual(["ctrl+o"]); // no platform → non-macOS
  });

  it("keeps saved bindings literally — no migration of ctrl-form bindings (N1)", () => {
    // A v0.2.0-saved "ctrl+o" means physical Ctrl+O on macOS after PT-38.
    const merged = mergeSettings({ shortcuts: { openImport: ["ctrl+o"] } }, "macos");
    expect(merged.shortcuts.openImport).toEqual(["ctrl+o"]);
  });
});

describe("mergeSettings", () => {
  it("returns the defaults for garbage input", () => {
    expect(mergeSettings()).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings("junk")).toEqual(DEFAULT_SETTINGS);
    expect(mergeSettings(42)).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid values and fills the rest from defaults", () => {
    const merged = mergeSettings({ theme: "dark", highlightColor: "#ff5500" });
    expect(merged.theme).toBe("dark");
    expect(merged.highlightColor).toBe("#ff5500");
    expect(merged.mouseWheelFunction).toBe("next-previous");
    expect(merged.folderHandling.replace).toBe(true);
  });

  it("validates nested slideshow settings", () => {
    const merged = mergeSettings({ slideshow: { interval: 30, order: "random" } });
    expect(merged.slideshow.interval).toBe(30);
    expect(merged.slideshow.order).toBe("random");
    expect(merged.slideshow.transition).toBe("simple");
    expect(merged.slideshow.repeat).toBe("once");
  });

  it("rejects invalid enum values and colors", () => {
    const merged = mergeSettings({
      theme: "neon",
      mouseWheelFunction: "banana",
      highlightColor: "red",
      slideshow: { order: "shuffle", repeat: "forever", interval: -3 },
    });
    expect(merged.theme).toBe("system");
    expect(merged.mouseWheelFunction).toBe("next-previous");
    expect(merged.highlightColor).toBe("#d97706");
    expect(merged.slideshow.order).toBe("sequential");
    expect(merged.slideshow.repeat).toBe("once");
    expect(merged.slideshow.interval).toBe(5);
  });

  it("validates the transition duration against the bounds", () => {
    expect(mergeSettings({ slideshow: { transitionDuration: 0.2 } }).slideshow.transitionDuration).toBe(0.2);
    expect(mergeSettings({ slideshow: { transitionDuration: 1.5 } }).slideshow.transitionDuration).toBe(1.5);
    // Out of range values are clamped.
    expect(mergeSettings({ slideshow: { transitionDuration: 0.01 } }).slideshow.transitionDuration).toBe(0.1);
    expect(mergeSettings({ slideshow: { transitionDuration: 99 } }).slideshow.transitionDuration).toBe(5);
    // Garbage values fall back to the default.
    expect(mergeSettings({ slideshow: { transitionDuration: "banana" } }).slideshow.transitionDuration).toBe(0.5);
    // Float drift is rounded to 0.1 s (0.7999999999999999 → 0.8).
    expect(mergeSettings({ slideshow: { transitionDuration: 0.7999999999999999 } }).slideshow.transitionDuration).toBe(0.8);
    expect(mergeSettings({ slideshow: { transitionDuration: -1 } }).slideshow.transitionDuration).toBe(0.5);
    expect(mergeSettings({ slideshow: { transitionDuration: 0 } }).slideshow.transitionDuration).toBe(0.5);
  });

  it("validates the transition against the known list", () => {
    expect(mergeSettings({ slideshow: { transition: "fade" } }).slideshow.transition).toBe("fade");
    expect(mergeSettings({ slideshow: { transition: "slide" } }).slideshow.transition).toBe("slide");
    expect(mergeSettings({ slideshow: { transition: "none" } }).slideshow.transition).toBe("simple"); // removed → default
    expect(mergeSettings({ slideshow: { transition: "bogus" } }).slideshow.transition).toBe("simple");
    expect(mergeSettings({ slideshow: { transition: "" } }).slideshow.transition).toBe("simple");
    expect(mergeSettings({ slideshow: { transition: 42 } }).slideshow.transition).toBe("simple");
  });

  it("coerces a string interval that is a positive number", () => {
    const merged = mergeSettings({ slideshow: { interval: "12" } });
    expect(merged.slideshow.interval).toBe(12);
  });

  it("validates the folder handling block", () => {
    const merged = mergeSettings({ folderHandling: { expandMode: "ask", replace: "yes" } });
    expect(merged.folderHandling.expandMode).toBe("ask");
    expect(merged.folderHandling.replace).toBe(true); // invalid -> default
  });

  it("falls back to never for invalid or missing expandMode (legacy recursive is ignored)", () => {
    // PT-14 replaced `recursive` with `expandMode`; an old settings block
    // carrying `recursive` must not resurrect the removed field.
    expect(mergeSettings({ folderHandling: { expandMode: "sometimes" } }).folderHandling.expandMode).toBe("never");
    expect(mergeSettings({ folderHandling: { expandMode: 42 } }).folderHandling.expandMode).toBe("never");
    expect(mergeSettings({ folderHandling: { recursive: true } }).folderHandling.expandMode).toBe("never");
    expect(mergeSettings({ folderHandling: { recursive: true } }).folderHandling.recursive).toBeUndefined();
    expect(mergeSettings({}).folderHandling.expandMode).toBe("never");
  });

  it("validates the cache policy mode and folders", () => {
    const merged = mergeSettings({ cachePolicy: { mode: "onExit", thumbnails: { maxAgeHours: 48 } } });
    expect(merged.cachePolicy.mode).toBe("onExit");
    // Absent fields fall back to the default folder policy.
    expect(merged.cachePolicy.thumbnails).toEqual({ maxAgeHours: 48, maxSizeBytes: 256 * 1024 * 1024 });
    // A settings file without the PT-23 `full` folder gets the default too.
    expect(merged.cachePolicy.full).toEqual({ maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 });
  });

  it("merges and validates the full-image cache folder independently (PT-23)", () => {
    const merged = mergeSettings({ cachePolicy: { mode: "limited", full: { maxAgeHours: 48 } } });
    expect(merged.cachePolicy.full).toEqual({ maxAgeHours: 48, maxSizeBytes: 256 * 1024 * 1024 });
    // An invalid full folder (no limit) falls back to the default.
    const invalid = mergeSettings({ cachePolicy: { mode: "limited", full: { maxAgeHours: null, maxSizeBytes: null } } });
    expect(invalid.cachePolicy.full).toEqual({ maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 });
    // neverCache keeps stored full limits (ignored, not erased).
    const never = mergeSettings({ cachePolicy: { mode: "neverCache", full: { maxAgeHours: null, maxSizeBytes: null } } });
    expect(never.cachePolicy.full).toEqual({ maxAgeHours: null, maxSizeBytes: null });
  });

  it("treats explicit null limits as unlimited and requires at least one limit per folder", () => {
    const merged = mergeSettings({ cachePolicy: { mode: "limited", thumbnails: { maxAgeHours: null, maxSizeBytes: null } } });
    // Invalid folder (no limit set) → default policy for that folder.
    expect(merged.cachePolicy.thumbnails).toEqual({ maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 });
    // One limit set keeps the explicit null for the other field.
    const one = mergeSettings({ cachePolicy: { mode: "limited", thumbnails: { maxAgeHours: null, maxSizeBytes: 1024 } } });
    expect(one.cachePolicy.thumbnails).toEqual({ maxAgeHours: null, maxSizeBytes: 1024 });
  });

  it("falls back to the default mode for unknown values", () => {
    expect(mergeSettings({ cachePolicy: { mode: "banana" } }).cachePolicy.mode).toBe("limited");
    expect(mergeSettings({ cachePolicy: { mode: "neverCache" } }).cachePolicy.mode).toBe("neverCache");
  });

  it("keeps stored limits in neverCache mode (they are ignored, not erased)", () => {
    const merged = mergeSettings({ cachePolicy: { mode: "neverCache", thumbnails: { maxAgeHours: null, maxSizeBytes: null } } });
    expect(merged.cachePolicy.thumbnails).toEqual({ maxAgeHours: null, maxSizeBytes: null });
  });

  it("validates hideOverlayAfterSeconds (0 = never hide)", () => {
    expect(mergeSettings().hideOverlayAfterSeconds).toBe(2); // default
    expect(mergeSettings({ hideOverlayAfterSeconds: 0 }).hideOverlayAfterSeconds).toBe(0); // never hide — kept
    expect(mergeSettings({ hideOverlayAfterSeconds: 5 }).hideOverlayAfterSeconds).toBe(5);
    expect(mergeSettings({ hideOverlayAfterSeconds: 2.9 }).hideOverlayAfterSeconds).toBe(2); // floors
    expect(mergeSettings({ hideOverlayAfterSeconds: 300 }).hideOverlayAfterSeconds).toBe(300);
    expect(mergeSettings({ hideOverlayAfterSeconds: 999 }).hideOverlayAfterSeconds).toBe(300); // clamped
    expect(mergeSettings({ hideOverlayAfterSeconds: -1 }).hideOverlayAfterSeconds).toBe(2); // negative → default
    expect(mergeSettings({ hideOverlayAfterSeconds: "banana" }).hideOverlayAfterSeconds).toBe(2); // invalid → default
    expect(mergeSettings({ hideOverlayAfterSeconds: "7" }).hideOverlayAfterSeconds).toBe(7); // coerces numeric strings
  });

  it("validates holdOverlayWhileHovered (default true)", () => {
    expect(mergeSettings().holdOverlayWhileHovered).toBe(true); // default
    expect(mergeSettings({ holdOverlayWhileHovered: false }).holdOverlayWhileHovered).toBe(false);
    expect(mergeSettings({ holdOverlayWhileHovered: true }).holdOverlayWhileHovered).toBe(true);
    expect(mergeSettings({ holdOverlayWhileHovered: "banana" }).holdOverlayWhileHovered).toBe(true); // invalid → default
    expect(mergeSettings({ holdOverlayWhileHovered: 0 }).holdOverlayWhileHovered).toBe(true); // not a boolean → default
  });

  it("treats invalid numbers as defaults, never silently unlimited", () => {
    const merged = mergeSettings({ cachePolicy: { mode: "limited", thumbnails: { maxAgeHours: "banana" } } });
    expect(merged.cachePolicy.thumbnails.maxAgeHours).toBe(168);
  });
});

describe("slideshow transitions", () => {
  it("exposes the three selectable transitions in dropdown order", () => {
    expect(SLIDESHOW_TRANSITIONS.map((t) => t.value)).toEqual(["simple", "fade", "slide"]);
    expect(SLIDESHOW_TRANSITIONS.map((t) => t.label)).toEqual(["Simple", "Fade", "Slide"]);
  });

  it("labels the known transitions", () => {
    expect(transitionLabel("simple")).toBe("Simple");
    expect(transitionLabel("fade")).toBe("Fade");
    expect(transitionLabel("slide")).toBe("Slide");
    expect(transitionLabel("bogus")).toBe("Simple");
    expect(transitionLabel(undefined)).toBe("Simple");
  });
});

describe("shortcuts", () => {
  it("defaults to the documented default bindings", () => {
    expect(DEFAULT_SETTINGS.shortcuts.prev).toEqual(["arrowleft", "arrowup"]);
    expect(DEFAULT_SETTINGS.shortcuts.next).toEqual(["arrowright", "arrowdown"]);
    expect(DEFAULT_SETTINGS.shortcuts.zoomIn).toEqual(["+", "ctrl+="]);
    expect(DEFAULT_SETTINGS.shortcuts.zoomOriginal).toEqual(["9"]);
    expect(DEFAULT_SETTINGS.shortcuts.toggleSlideshow).toEqual(["s", "ctrl+s", "space"]);
  });

  it("merges stored shortcuts, normalizing and deduping them", () => {
    const merged = mergeSettings({
      shortcuts: { prev: ["CTRL+SHIFT+F", "ctrl+shift+f", "bogus+binding"] },
    });
    expect(merged.shortcuts.prev).toEqual(["ctrl+shift+f"]);
    // Untouched commands keep defaults.
    expect(merged.shortcuts.next).toEqual(["arrowright", "arrowdown"]);
  });

  it("keeps an explicitly unbound command", () => {
    const merged = mergeSettings({ shortcuts: { next: [] } });
    expect(merged.shortcuts.next).toEqual([]);
  });

  it("round-trips through mergeSettings", () => {
    const custom = {
      prev: ["ctrl+p", "ctrl+shift+p"],
      zoomIn: ["ctrl+plus"],
    };
    const merged = mergeSettings({ shortcuts: custom });
    expect(merged.shortcuts.prev).toEqual(["ctrl+p", "ctrl+shift+p"]);
    expect(merged.shortcuts.zoomIn).toEqual(["ctrl++"]);
  });

  it("accepts numpad bindings through the merge path (valid + deduped)", () => {
    const merged = mergeSettings({ shortcuts: { zoomFit: ["numpad0", "numpad0", "bogus+binding"] } });
    expect(merged.shortcuts.zoomFit).toEqual(["numpad0"]);
  });

  it("keeps legacy (top-row) stored strings unchanged through the merge path", () => {
    // Bindings captured before code-based matching (and legacy captures that
    // stored e.g. "shift++") remain valid and keep their meaning: top-row keys.
    const merged = mergeSettings({ shortcuts: { toggleSlideshow: ["shift++", "space"] } });
    expect(merged.shortcuts.toggleSlideshow).toEqual(["shift++", "space"]);
  });
});

describe("applyTheme", () => {
  let root;

  beforeEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.removeProperty("--highlight");
    root = document.documentElement;
  });

  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.documentElement.style.removeProperty("--highlight");
  });

  it("sets the highlight CSS variable on the root element", () => {
    applyTheme({ ...DEFAULT_SETTINGS, highlightColor: "#112233" }, { root });
    expect(root.style.getPropertyValue("--highlight")).toBe("#112233");
  });

  it("applies an explicit light theme and skips the media listener", () => {
    applyTheme({ ...DEFAULT_SETTINGS, theme: "light" }, { root });
    expect(root.getAttribute("data-theme")).toBe("light");
  });

  it("applies an explicit dark theme", () => {
    applyTheme({ ...DEFAULT_SETTINGS, theme: "dark" }, { root });
    expect(root.getAttribute("data-theme")).toBe("dark");
  });

  it("resolves the system theme from the OS preference and listens for changes", () => {
    const listeners = new Set();
    const fakeMedia = {
      matches: true,
      addEventListener: (_event, fn) => listeners.add(fn),
      removeEventListener: (_event, fn) => listeners.delete(fn),
    };
    const fakeMatchMedia = (query) => {
      expect(query).toBe("(prefers-color-scheme: dark)");
      return fakeMedia;
    };

    const cleanup = applyTheme(
      { ...DEFAULT_SETTINGS, theme: "system" },
      { root, matchMedia: fakeMatchMedia },
    );

    expect(root.getAttribute("data-theme")).toBe("dark");
    expect(listeners.size).toBe(1);

    // Simulate the OS switching to light.
    fakeMedia.matches = false;
    for (const fn of [...listeners]) fn();
    expect(root.getAttribute("data-theme")).toBe("light");

    cleanup();
    expect(listeners.size).toBe(0);
  });

  it("keeps the unresolved system theme when matchMedia is unavailable", () => {
    applyTheme(
      { ...DEFAULT_SETTINGS, theme: "system" },
      { root, matchMedia: () => null },
    );
    expect(root.getAttribute("data-theme")).toBe("system");
  });
});

describe("cycleTheme", () => {
  it("cycles system → light → dark → system", () => {
    expect(cycleTheme("system")).toBe("light");
    expect(cycleTheme("light")).toBe("dark");
    expect(cycleTheme("dark")).toBe("system");
  });

  it("falls back to system for unknown values", () => {
    expect(cycleTheme("banana")).toBe("system");
    expect(cycleTheme(undefined)).toBe("system");
    expect(cycleTheme("")).toBe("system");
  });

  it("the cycle order contains exactly the three themes", () => {
    expect([...THEME_CYCLE]).toEqual(["system", "light", "dark"]);
  });
});

describe("themeIcon / themeName / themeButtonLabel", () => {
  it("returns an SVG icon per theme", () => {
    expect(themeIcon("light")).toContain('data-icon="light"');
    expect(themeIcon("dark")).toContain('data-icon="dark"');
    expect(themeIcon("system")).toContain('data-icon="system"');
    expect(themeIcon("banana")).toContain('data-icon="system"');
  });

  it("icons are inline SVGs with aria-hidden markup", () => {
    for (const theme of ["light", "dark", "system"]) {
      const icon = themeIcon(theme);
      expect(icon).toContain("<svg");
      expect(icon).toContain('aria-hidden="true"');
    }
  });

  it("returns a readable name per theme", () => {
    expect(themeName("light")).toBe("Light");
    expect(themeName("dark")).toBe("Dark");
    expect(themeName("system")).toBe("System");
    expect(themeName("banana")).toBe("System");
  });

  it("labels the button with the current theme and the next one", () => {
    expect(themeButtonLabel("system")).toBe("Theme: System — click to switch to Light");
    expect(themeButtonLabel("light")).toBe("Theme: Light — click to switch to Dark");
    expect(themeButtonLabel("dark")).toBe("Theme: Dark — click to switch to System");
  });
});

describe("cache policy unit conversion helpers", () => {
  it("ageToDisplay shows days only for whole-day values, otherwise hours", () => {
    expect(ageToDisplay(168)).toEqual({ value: 7, unit: "d" }); // whole days → days
    expect(ageToDisplay(24)).toEqual({ value: 1, unit: "d" }); // whole day → days
    expect(ageToDisplay(48)).toEqual({ value: 2, unit: "d" }); // whole days → days
    expect(ageToDisplay(12)).toEqual({ value: 12, unit: "h" }); // not whole days → hours
    expect(ageToDisplay(5)).toEqual({ value: 5, unit: "h" }); // odd hours → hours
    expect(ageToDisplay(null)).toBeNull(); // unlimited → null
    expect(ageToDisplay(0)).toBeNull(); // non-positive → null
  });

  it("sizeToDisplay shows GB only for whole GiB, otherwise MB", () => {
    expect(sizeToDisplay(2 * 1024 * 1024 * 1024)).toEqual({ value: 2, unit: "gb" }); // whole GiB → GB
    expect(sizeToDisplay(1024 * 1024 * 1024)).toEqual({ value: 1, unit: "gb" }); // exact 1 GiB → GB
    expect(sizeToDisplay(256 * 1024 * 1024)).toEqual({ value: 256, unit: "mb" }); // not whole GiB → MB
    expect(sizeToDisplay(1500 * 1024 * 1024)).toEqual({ value: 1500, unit: "mb" }); // odd → MB (no rounding down of real values)
    expect(sizeToDisplay(null)).toBeNull(); // unlimited → null
    expect(sizeToDisplay(0)).toBeNull(); // non-positive → null
  });

  it("ageFromDisplay and sizeFromDisplay convert display values back to base units", () => {
    expect(ageFromDisplay(7, "d")).toBe(168); // days → hours
    expect(ageFromDisplay(12, "h")).toBe(12); // hours → hours
    expect(ageFromDisplay(1, "d")).toBe(24); // one day → 24 h
    expect(ageFromDisplay(0, "d")).toBeNull(); // non-positive → unlimited (null)
    expect(sizeFromDisplay(2, "gb")).toBe(2 * 1024 * 1024 * 1024); // GB → bytes
    expect(sizeFromDisplay(256, "mb")).toBe(256 * 1024 * 1024); // MB → bytes
    expect(sizeFromDisplay(0, "mb")).toBeNull(); // non-positive → null
  });

  it("display round-trips: display → base → display is stable for app-written values", () => {
    // Ages written by the modal are whole hours (display: days or hours).
    for (const h of [5, 12, 24, 168]) {
      const display = ageToDisplay(h);
      expect(ageFromDisplay(display.value, display.unit)).toBe(h);
    }
    // Sizes written by the modal are whole MB or GiB (tiny byte values display as a floor of 1 MB by design).
    for (const b of [256 * 1024 * 1024, 2 * 1024 * 1024 * 1024]) {
      const display = sizeToDisplay(b);
      expect(sizeFromDisplay(display.value, display.unit)).toBe(b);
    }
  });
});
