import { describe, it, expect } from "vitest";

import { loadSystemLocale } from "./locale.js";

describe("loadSystemLocale (PT-40)", () => {
  it("returns the backend tag when the command answers", async () => {
    const tag = await loadSystemLocale(async () => "de-CH");
    expect(tag).toBe("de-CH");
  });

  it("answers null when the backend has no tag (macOS, backend-less runs)", async () => {
    // null = "keep the webview default" — never a guessed language tag.
    expect(await loadSystemLocale(async () => null)).toBe(null);
    expect(await loadSystemLocale(async () => undefined)).toBe(null);
  });

  it("answers null when the command fails", async () => {
    // Outside a Tauri webview (dev server, tests) the invoke rejects.
    const tag = await loadSystemLocale(async () => {
      throw new Error("no tauri bridge");
    });
    expect(tag).toBe(null);
  });
});
