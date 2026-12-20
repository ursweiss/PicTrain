import { describe, it, expect } from "vitest";
import { PLATFORM_TAGS, isPlatformTag, isMacOS, primaryModifierName } from "./platform.js";

describe("platform vocabulary (PT-38)", () => {
  it("lists the backend platform tags", () => {
    expect(PLATFORM_TAGS).toEqual(["macos", "linux", "windows"]);
  });

  it("validates platform tags", () => {
    expect(isPlatformTag("macos")).toBe(true);
    expect(isPlatformTag("linux")).toBe(true);
    expect(isPlatformTag("windows")).toBe(true);
    expect(isPlatformTag("darwin")).toBe(false);
    expect(isPlatformTag("")).toBe(false);
    expect(isPlatformTag(undefined)).toBe(false);
    expect(isPlatformTag(42)).toBe(false);
  });

  it("recognises macOS only", () => {
    expect(isMacOS("macos")).toBe(true);
    expect(isMacOS("linux")).toBe(false);
    expect(isMacOS("windows")).toBe(false);
    expect(isMacOS(undefined)).toBe(false);
  });

  it("names the primary modifier per platform", () => {
    expect(primaryModifierName("macos")).toBe("Cmd");
    expect(primaryModifierName("linux")).toBe("Ctrl");
    expect(primaryModifierName("windows")).toBe("Ctrl");
    // Unknown/missing platform falls back to the non-macOS naming.
    expect(primaryModifierName(undefined)).toBe("Ctrl");
  });
});
