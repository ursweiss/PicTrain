import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { DEFAULT_SETTINGS, mergeSettings, applyTheme } from "./settings.js";

describe("DEFAULT_SETTINGS", () => {
  it("documents the MVP defaults", () => {
    expect(DEFAULT_SETTINGS.theme).toBe("system");
    expect(DEFAULT_SETTINGS.highlightColor).toBe("#3b82f6");
    expect(DEFAULT_SETTINGS.mouseWheelFunction).toBe("next-previous");
    expect(DEFAULT_SETTINGS.restoreWindowSizePosition).toBe(true);
    expect(DEFAULT_SETTINGS.slideshow).toEqual({
      interval: 5,
      transition: "simple",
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

describe("shortcuts", () => {
  it("defaults to the documented default bindings", () => {
    expect(DEFAULT_SETTINGS.shortcuts.prev).toEqual(["arrowleft"]);
    expect(DEFAULT_SETTINGS.shortcuts.next).toEqual(["arrowright"]);
    expect(DEFAULT_SETTINGS.shortcuts.zoomIn).toEqual(["ctrl+="]);
    expect(DEFAULT_SETTINGS.shortcuts.toggleSlideshow).toEqual(["space"]);
  });

  it("merges stored shortcuts, normalizing and deduping them", () => {
    const merged = mergeSettings({
      shortcuts: { prev: ["CTRL+SHIFT+F", "ctrl+shift+f", "bogus+binding"] },
    });
    expect(merged.shortcuts.prev).toEqual(["ctrl+shift+f"]);
    // Untouched commands keep defaults.
    expect(merged.shortcuts.next).toEqual(["arrowright"]);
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
