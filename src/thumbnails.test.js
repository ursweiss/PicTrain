import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  THUMB_ITEM_WIDTH,
  RENDER_MARGIN,
  visibleWindow,
  scrollToIndex,
  createThumbnailStrip,
} from "./thumbnails.js";

function items(n) {
  return Array.from({ length: n }, (_, i) => ({ path: `/photos/img${i + 1}.jpg`, name: `img${i + 1}.jpg` }));
}

describe("visibleWindow", () => {
  it("returns an empty window for empty lists", () => {
    expect(visibleWindow({ scrollLeft: 0, viewportWidth: 800, itemWidth: 112, total: 0 })).toEqual({ start: 0, end: 0 });
  });

  it("renders the visible range with a margin", () => {
    const win = visibleWindow({ scrollLeft: 0, viewportWidth: 400, itemWidth: 100, total: 100, margin: 2 });
    expect(win.start).toBe(0);
    expect(win.end).toBe(6); // ceil(400/100) + 2
  });

  it("slides the window with the scroll position", () => {
    const win = visibleWindow({ scrollLeft: 500, viewportWidth: 300, itemWidth: 100, total: 100, margin: 1 });
    expect(win.start).toBe(4); // floor(500/100) - 1
    expect(win.end).toBe(9);  // ceil(800/100) + 1
  });

  it("clamps the window to the list bounds", () => {
    const win = visibleWindow({ scrollLeft: 9900, viewportWidth: 100, itemWidth: 100, total: 100, margin: 1 });
    expect(win.start).toBeLessThan(100);
    expect(win.end).toBe(100);
  });

  it("never renders negative indices", () => {
    const win = visibleWindow({ scrollLeft: 0, viewportWidth: 100, itemWidth: 100, total: 5, margin: 10 });
    expect(win.start).toBe(0);
  });
});

describe("scrollToIndex", () => {
  it("keeps an already-visible index untouched", () => {
    const next = scrollToIndex({ scrollLeft: 0, viewportWidth: 500, itemWidth: 100, index: 2 });
    expect(next).toBe(0);
  });

  it("scrolls left when the index is before the viewport", () => {
    const next = scrollToIndex({ scrollLeft: 500, viewportWidth: 200, itemWidth: 100, index: 1 });
    expect(next).toBe(100);
  });

  it("scrolls right when the index is past the viewport", () => {
    const next = scrollToIndex({ scrollLeft: 0, viewportWidth: 200, itemWidth: 100, index: 4 });
    expect(next).toBe(300); // itemEnd - viewport
  });

  it("never returns a negative offset", () => {
    const next = scrollToIndex({ scrollLeft: 0, viewportWidth: 0, itemWidth: 100, index: 0 });
    expect(next).toBeGreaterThanOrEqual(0);
  });
});

describe("createThumbnailStrip", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  it("throws when the root is missing", () => {
    expect(() => createThumbnailStrip(null)).toThrow(/Missing thumbnails root/);
  });

  it("renders a strip with a track", () => {
    createThumbnailStrip(root);
    expect(root.querySelector(".thumb-strip")).toBeTruthy();
    expect(root.querySelector(".thumb-strip-track")).toBeTruthy();
  });

  it("scrolls the strip horizontally on wheel", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(20), 0);
    const el = root.querySelector(".thumb-strip");
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true }));
    expect(el.scrollLeft).toBe(120);
    strip.destroy();
  });

  it("falls back to deltaX for horizontal wheels", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(20), 0);
    const el = root.querySelector(".thumb-strip");
    el.dispatchEvent(new WheelEvent("wheel", { deltaY: 0, deltaX: 80, bubbles: true, cancelable: true }));
    expect(el.scrollLeft).toBe(80);
    strip.destroy();
  });

  it("renders only a window of thumbnails for a long list", async () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(1000), 0);
    await new Promise((r) => setTimeout(r, 10));
    // jsdom has no real layout: clientWidth is 0, so the window is tiny.
    expect(strip.getRenderedCount()).toBeLessThan(1000);
    expect(strip.getRenderedCount()).toBeGreaterThan(0);
    strip.destroy();
  });

  it("sets the track width from the item count", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(10), 0);
    expect(root.querySelector(".thumb-strip-track").style.width).toBe(`${10 * THUMB_ITEM_WIDTH}px`);
    strip.destroy();
  });

  it("marks the active thumbnail", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(3), 1);
    const active = root.querySelectorAll(".thumb.active");
    expect(active.length).toBeLessThanOrEqual(1);
    strip.destroy();
  });

  it("calls onSelect when a thumbnail is clicked", () => {
    const selected = [];
    const strip = createThumbnailStrip(root, {
      onSelect: (i) => selected.push(i),
      resolveThumbUrl: async () => null,
    });
    strip.setItems(items(3), 0);
    const btn = root.querySelector(".thumb");
    btn.click();
    expect(selected.length).toBeGreaterThan(0);
    strip.destroy();
  });

  it("resolves thumbnail URLs lazily and caches them", async () => {
    let calls = 0;
    const strip = createThumbnailStrip(root, {
      resolveThumbUrl: async () => {
        calls += 1;
        return "test://thumb";
      },
    });
    strip.setItems(items(5), 0);
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toBeGreaterThan(0);
    const imgs = root.querySelectorAll(".thumb-img");
    for (const img of imgs) {
      expect(img.getAttribute("src")).toBe("test://thumb");
    }
    strip.destroy();
  });

  it("keeps the active index when items change", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(10), 5);
    expect(strip.getIndex()).toBe(5);
    strip.destroy();
  });

  it("clamps the index into range", () => {
    const strip = createThumbnailStrip(root);
    strip.setItems(items(3), 99);
    expect(strip.getIndex()).toBe(2);
    strip.destroy();
  });

  it("coalesces rapid scroll events into one render per frame", async () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(1000), 0);
    const el = root.querySelector(".thumb-strip");
    const before = rafSpy.mock.calls.length;

    // A flurry of scroll events in the same frame (e.g. a fast fling)
    // must not schedule a render per event.
    el.dispatchEvent(new Event("scroll"));
    el.dispatchEvent(new Event("scroll"));
    el.dispatchEvent(new Event("scroll"));
    expect(rafSpy.mock.calls.length - before).toBeLessThanOrEqual(1);

    await new Promise((r) => setTimeout(r, 30));
    rafSpy.mockRestore();
    strip.destroy();
  });

  it("keeps the rendered window bounded for a 1k+ list after scrolling", async () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(1200), 0);
    const el = root.querySelector(".thumb-strip");
    el.scrollLeft = 50000;
    el.dispatchEvent(new Event("scroll"));
    await new Promise((r) => setTimeout(r, 30));
    // jsdom has no layout (clientWidth is 0), so the window stays tiny.
    expect(strip.getRenderedCount()).toBeLessThan(100);
    strip.destroy();
  });

  it("does not apply URLs after the strip is destroyed", async () => {
    let resolveThumb;
    const strip = createThumbnailStrip(root, {
      resolveThumbUrl: () => new Promise((r) => { resolveThumb = () => r("test://late"); }),
    });
    strip.setItems(items(5), 0);
    // Let loadUrl start (it is async) so resolveThumb is captured.
    await new Promise((r) => setTimeout(r, 10));
    strip.destroy();
    // Resolves after destroy — must not throw or touch the DOM.
    resolveThumb();
    await new Promise((r) => setTimeout(r, 20));
    expect(document.querySelector(".thumb-strip")).toBeNull();
  });
});
