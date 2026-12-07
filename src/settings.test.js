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
} from "./settings.js";

describe("DEFAULT_SETTINGS", () => {
  it("documents the MVP defaults", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.highlightColor).toBe("#3b82f6");
    expect(DEFAULT_SETTINGS.mouseWheelFunction).toBe("next-previous");
    expect(DEFAULT_SETTINGS.restoreWindowSizePosition).toBe(true);
    expect(DEFAULT_SETTINGS.slideshow).toEqual({
      interval: 5,
      transition: "simple",
      transitionDuration: 0.5,
      order: "sequential",
      repeat: "once",
    });
    expect(DEFAULT_SETTINGS.folderHandling).toEqual({ recursive: false, replace: true });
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
    expect(merged.highlightColor).toBe("#3b82f6");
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
    const merged = mergeSettings({ folderHandling: { recursive: true, replace: "yes" } });
    expect(merged.folderHandling.recursive).toBe(true);
    expect(merged.folderHandling.replace).toBe(true); // invalid -> default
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
