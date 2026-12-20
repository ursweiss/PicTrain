import { describe, it, expect } from "vitest";
import { ICONS, icon } from "./icons.js";

describe("ICONS", () => {
  it("exposes the expected icon names", () => {
    expect(Object.keys(ICONS).sort()).toEqual([
      "check",
      "chevron-down",
      "chevron-up",
      "close",
      "copy",
      "dark",
      "drop-hint",
      "exit-fullscreen",
      "fullscreen",
      "github",
      "home",
      "kofi",
      "lifebuoy",
      "light",
      "minus",
      "next",
      "pause",
      "play",
      "plus",
      "prev",
      "settings",
      "spinner",
      "system",
      "window-maximize",
      "window-restore",
    ]);
  });

  it("every icon is inline SVG markup with a stable data-icon marker", () => {
    for (const [name, markup] of Object.entries(ICONS)) {
      expect(markup).toContain("<svg");
      expect(markup).toContain(`data-icon="${name}"`);
      expect(markup).toContain('aria-hidden="true"');
    }
  });

  it("every icon carries a currentColor stroke or fill (inherits button color)", () => {
    for (const markup of Object.values(ICONS)) {
      expect(markup).toContain("currentColor");
    }
  });

  it("the map is frozen (no runtime mutation)", () => {
    expect(Object.isFrozen(ICONS)).toBe(true);
  });
});

describe("icon()", () => {
  it("returns the markup for known names", () => {
    expect(icon("play")).toBe(ICONS.play);
    expect(icon("settings")).toBe(ICONS.settings);
  });

  it("returns an empty string for unknown names (never throws)", () => {
    expect(icon("banana")).toBe("");
    expect(icon("")).toBe("");
  });
});
