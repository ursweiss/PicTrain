import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  THUMB_ITEM_WIDTH,
  RENDER_MARGIN,
  visibleWindow,
  scrollToIndex,
  createThumbnailStrip,
  __resetSessionEpoch,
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
  // Centered-with-clamp (PT-18): the target is absolute — the current scroll
  // position never influences the result. raw = index*w + w/2 - viewport/2,
  // clamped to [0, total*w - viewport].
  it("centers the index in the viewport", () => {
    // item 5 center = 550, half viewport = 250 → 300
    const next = scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 5, total: 100 });
    expect(next).toBe(300);
  });

  it("clamps to 0 for the first images — the selection sits at the very left", () => {
    // item 0 center = 50 < half viewport = 250 → negative target → 0
    const next = scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 0, total: 100 });
    expect(next).toBe(0);
  });

  it("clamps to the track end for the last images — the selection sits at the very right", () => {
    // max = 100*100 - 500 = 9500; item 99 target = 9700 → clamped to max
    const next = scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 99, total: 100 });
    expect(next).toBe(9500);
  });

  it("never exposes whitespace — the end clamp is exactly track width minus viewport", () => {
    const max = 100 * 100 - 500;
    // item 98 target = 9600 > max → lands exactly on the track's right edge
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 98, total: 100 })).toBe(max);
    // item 60 target = 5800 < max → not clamped, the bar scrolls behind the selection
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 60, total: 100 })).toBe(5800);
  });

  it("subtracts the trailing slot gap (endGap) from the end clamp", () => {
    // the visual content ends endGap px before the track — clamping to the
    // track end would leave a gap one slot-gap wider than the left edge
    const next = scrollToIndex({ viewportWidth: 500, itemWidth: 112, index: 9, total: 10, endGap: 8 });
    expect(next).toBe(10 * 112 - 8 - 500); // 612 — the last thumb's edge at the viewport end
    // mid-list targets stay untouched by the gap
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 112, index: 5, total: 100, endGap: 8 })).toBe(5 * 112 + 56 - 250);
  });

  it("stays at 0 when the list fits inside the viewport", () => {
    // track = 3*100 = 300 < viewport 500 → max = 0
    const next = scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 2, total: 3 });
    expect(next).toBe(0);
  });

  it("returns 0 for invalid input", () => {
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: -1, total: 10 })).toBe(0);
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: 2, total: 0 })).toBe(0);
    expect(scrollToIndex({ viewportWidth: 500, itemWidth: 100, index: NaN, total: 10 })).toBe(0);
  });

  it("handles a zero viewport without crashing", () => {
    const next = scrollToIndex({ viewportWidth: 0, itemWidth: 100, index: 3, total: 10 });
    expect(next).toBeGreaterThanOrEqual(0);
  });
});

describe("createThumbnailStrip", () => {
  let root;

  beforeEach(() => {
    // The epoch counter is session-wide by design (PT-13) — reset it so each
    // test starts from a deterministic epoch.
    __resetSessionEpoch();
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  it("throws when the root is missing", () => {
    expect(() => createThumbnailStrip(null)).toThrow(/Missing thumbnails root/);
  });

  it("renders a strip with a track", () => {
    const strip = createThumbnailStrip(root);
    expect(root.querySelector(".thumb-strip")).toBeTruthy();
    expect(root.querySelector(".thumb-strip-track")).toBeTruthy();
    strip.destroy(); // keep the window listener lifecycle clean (leaks otherwise)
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

  // jsdom has no real layout (clientWidth is always 0) — stub the viewport so
  // the centering math (PT-18) runs against a realistic width.
  function stubViewport(el, width) {
    Object.defineProperty(el, "clientWidth", { value: width, configurable: true });
  }

  it("centers the active thumbnail on navigation (setActive)", () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(100), 0);
    const el = root.querySelector(".thumb-strip");
    stubViewport(el, 500);
    strip.setActive(50);
    // item 50 center = 50*112 + 56 = 5656, half viewport = 250 → 5406
    expect(el.scrollLeft).toBe(50 * THUMB_ITEM_WIDTH + THUMB_ITEM_WIDTH / 2 - 250);
    strip.destroy();
  });

  it("clamps the selection to the track ends — first image left, last image right", () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(10), 0);
    const el = root.querySelector(".thumb-strip");
    stubViewport(el, 500);
    strip.setActive(0);
    expect(el.scrollLeft).toBe(0); // first image → very left
    strip.setActive(9);
    // last image → very right: track − slot gap (8) − content viewport
    expect(el.scrollLeft).toBe(10 * THUMB_ITEM_WIDTH - 8 - 500);
    strip.destroy();
  });

  it("re-centers the active thumbnail on window resize", () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(100), 0);
    const el = root.querySelector(".thumb-strip");
    stubViewport(el, 500);
    strip.setActive(50); // centered for the 500px viewport
    stubViewport(el, 900);
    window.dispatchEvent(new Event("resize"));
    // centered for the 900px viewport: 50*112 + 56 - 450 = 5206
    expect(el.scrollLeft).toBe(50 * THUMB_ITEM_WIDTH + THUMB_ITEM_WIDTH / 2 - 450);
    strip.destroy();
  });

  it("blurs a mouse-clicked thumbnail so its focus ring doesn't linger", () => {
    const strip = createThumbnailStrip(root, { onSelect: () => {} });
    strip.setItems(items(3), 0);
    const btn = root.querySelector(".thumb");
    btn.focus();
    // detail 1 = mouse click — the focus ring must not survive it
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(document.activeElement).not.toBe(btn);
    strip.destroy();
  });

  it("keeps focus when a thumbnail is activated by keyboard (click detail 0)", () => {
    const strip = createThumbnailStrip(root, { onSelect: () => {} });
    strip.setItems(items(3), 0);
    const btn = root.querySelector(".thumb");
    btn.focus();
    btn.dispatchEvent(new MouseEvent("click", { bubbles: true })); // detail 0 = keyboard
    expect(document.activeElement).toBe(btn);
    strip.destroy();
  });

  it("computes scroll targets against the content box (padding excluded)", () => {
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(100), 0);
    const el = root.querySelector(".thumb-strip");
    stubViewport(el, 540);
    el.style.paddingLeft = "10px";
    el.style.paddingRight = "20px";
    strip.setActive(50);
    // content width = 540 - 30 = 510 → center: 50*112 + 56 - 255 = 5401
    expect(el.scrollLeft).toBe(50 * THUMB_ITEM_WIDTH + THUMB_ITEM_WIDTH / 2 - 255);
    // last image clamps to visual content end − content width — the browser's
    // true max minus the trailing slot gap, so the trailing padding space stays
    // visible and the ring is never clipped
    strip.setActive(99);
    expect(el.scrollLeft).toBe(100 * THUMB_ITEM_WIDTH - 8 - 510);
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
      requestDebounceMs: 5,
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
      requestDebounceMs: 5,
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

  it("defers ensure requests until the strip settles (no per-frame requests)", async () => {
    let calls = 0;
    const strip = createThumbnailStrip(root, {
      requestDebounceMs: 50,
      resolveThumbUrl: async () => { calls += 1; return "test://thumb"; },
    });
    strip.setItems(items(5), 0); // synchronous DOM build — requests must NOT fire yet
    expect(calls).toBe(0);
    // Let the debounce elapse — requests fire for the rendered items.
    await new Promise((r) => setTimeout(r, 80));
    expect(calls).toBeGreaterThan(0);
    strip.destroy();
  });

  it("re-arms the request timer on every change — a fling fires requests only after it settles", async () => {
    let calls = 0;
    const strip = createThumbnailStrip(root, {
      requestDebounceMs: 50,
      resolveThumbUrl: async () => { calls += 1; return "test://thumb"; },
    });
    strip.setItems(items(1000), 0);
    const el = root.querySelector(".thumb-strip");
    // A flurry of scrolls — each re-arms the timer, so requests fire only after
    // the LAST change settles (~50 ms later), never per frame.
    for (let i = 0; i < 5; i++) {
      el.scrollLeft = (i + 1) * 1000;
      el.dispatchEvent(new Event("scroll"));
      await new Promise((r) => setTimeout(r, 10)); // keep re-arming faster than the debounce
    }
    expect(calls).toBe(0); // still re-arming — nothing fired yet
    await new Promise((r) => setTimeout(r, 70)); // let it settle
    expect(calls).toBeGreaterThan(0); // requests fired after the last change settled
    strip.destroy();
  });

  it("restores cached URLs on a rebuilt element without re-requesting (scroll back)", async () => {
    let calls = 0;
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async () => { calls += 1; return "test://thumb"; },
      });
      strip.setItems(items(20), 0);
      const el = root.querySelector(".thumb-strip");
    await new Promise((r) => setTimeout(r, 30)); // let the first settle fire requests
    expect(calls).toBeGreaterThan(0);
    const callsAfterOpen = calls;

    // Scroll far away (element for index 0 is removed), then back — the
    // cached URL must be restored on the rebuilt element without a new request.
    el.scrollLeft = 5000;
    el.dispatchEvent(new Event("scroll"));
    await new Promise((r) => setTimeout(r, 30)); // settle — requests fire for the new window
    el.scrollLeft = 0;
    el.dispatchEvent(new Event("scroll"));
    await new Promise((r) => setTimeout(r, 40)); // settle again
    expect(calls).toBeLessThanOrEqual(callsAfterOpen + 3, "cached items must not be re-requested after a scroll back (calls: %d → %d)", callsAfterOpen, calls);
    const firstThumb = root.querySelector(".thumb .thumb-img");
      expect(firstThumb?.getAttribute("src")).toBe("test://thumb"); // cached src restored on the rebuilt element
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("fills beyond the rendered window after the visible batch resolves", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async (item) => { seen.push(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1); return "test://thumb"; },
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(30), 0);
      el.scrollLeft = 10 * THUMB_ITEM_WIDTH; // window ~[7..15]
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 80)); // rAF + debounce (5 ms) + settle
      expect(seen).toContain(15); // forward — beyond the rendered window
      expect(seen).toContain(16);
      expect(seen).toContain(6); // backward — nearest first behind the window
      expect(seen).toContain(5);
      // The visible batch itself must also fire for rendered items — never fill alone.
      expect(seen).toContain(10);
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("keeps filling the whole list in bounded chunks until nothing cold remains (continuous fill)", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async (item) => { seen.push(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1); return "test://thumb"; },
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(60), 0); // larger than one chunk (24) — proves the loop continues past it
      el.scrollLeft = 10 * THUMB_ITEM_WIDTH; // window ~[7..15]
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 250)); // settle + several fill passes
      // The far end of the list was reached — a single bounded chunk could not have covered this.
      expect(seen).toContain(59); // last item — filled by a later chunk
      expect(seen).toContain(0); // first item — the backward side, also filled
      expect(new Set(seen).size).toBe(60); // everything in the list was requested
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("stops filling when everything is cached (no further requests)", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async (item) => { seen.push(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1); return "test://thumb"; },
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(30), 0);
      el.scrollLeft = 10 * THUMB_ITEM_WIDTH; // window ~[7..15]
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 120)); // settle + full fill
      const countAfterFill = seen.length;
      expect(countAfterFill).toBeGreaterThan(0);
      // A scroll that changes nothing about the window (same position, re-rendered)
      // must not fire requests for the already-cached items.
      el.dispatchEvent(new Event("scroll")); // re-render with the SAME scrollLeft
      await new Promise((r) => setTimeout(r, 80));
      expect(seen.slice(countAfterFill), "everything cached → nothing new may fire").toEqual([]);
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("never re-requests items that failed to resolve (one attempt, then skipped)", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async (item) => { seen.push(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1); return item?.name === "img4.jpg" ? null : "test://thumb"; }, // index 3 always fails
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(12), 0); // window ~[7..15] — index 3 inside it? no: scroll to put it in the window
      el.scrollLeft = 3 * THUMB_ITEM_WIDTH; // window ~[1..6] — index 3 inside the rendered band
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 150)); // settle + full fill
      const failures = seen.filter((i) => i === 3);
      expect(failures, "a failing item is requested at most once, never re-requested").toHaveLength(1);
      // ...but the rest of the list still fills around it.
      expect(seen).toContain(0); // backward edge filled despite the failure
      expect(seen).toContain(11); // far edge filled despite the failure
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("the fill chain survives window changes mid-chunk — no abort (deterministic)", async () => {
    // Regression for "fill stops after a certain amount of images even though more are missing".
    // The visible batch and the fill chain's first chunk resolve one step at a time, so
    // the window change mid-chunk is deterministic. The mock faithfully simulates the backend:
    // jobs superseded by a newer view are dropped (error reply → null), so the chain must
    // re-request cold items from the new window — not just restart and give up.
    const outstanding = []; // {i, epoch, resolve, settled} — every job awaiting resolution
    const issuedItems = []; // every item ever requested (stale included) — issue-time order
    let maxSeenEpoch = 0; // the highest epoch the strip has used — mirrors the backend's fresh-epoch partition
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: (item, epoch) => {
          const i = Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1;
          if (typeof epoch === "number" && epoch > maxSeenEpoch) {
            maxSeenEpoch = epoch; // a newer view appeared — every outstanding older job is dropped
            for (const j of outstanding) { if (!j.settled && j.epoch < maxSeenEpoch) { j.settled = true; j.resolve(null); } }
          } else if (typeof epoch === "number" && epoch < maxSeenEpoch) {
            return Promise.resolve(null); // superseded before it started — dropped immediately
          }
          return new Promise((r) => { outstanding.push({ i, epoch: typeof epoch === "number" ? epoch : maxSeenEpoch, resolve: r, settled: false }); issuedItems.push(i); });
        }, // fresh jobs only resolve when the test explicitly resolves them — nothing auto-succeeds
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(60), 0); // window [0..4]
      await new Promise((r) => setTimeout(r, 30)); // initial settle → visible batch [0..4] pending
      const firstBatch = outstanding.filter((j) => !j.settled && j.epoch === 1);
      expect(firstBatch.length, "visible batch must fire for the rendered window").toBeGreaterThanOrEqual(5);
      // Resolve the visible batch — its allSettled chain starts the fill loop.
      for (const j of firstBatch) { if (!j.settled) { j.settled = true; j.resolve("test://thumb"); } }
      await new Promise((r) => setTimeout(r, 40)); // chain fires chunk 1 (items ~5..28 pending)
      const afterChunk1 = issuedItems.filter((i) => i >= 5);
      expect(afterChunk1.length, "the chain must fire a fill chunk beyond the window").toBeGreaterThanOrEqual(5);
      // Now change the window MID-CHUNK (the reported failure mode) — items ~5..28 stay in flight.
      el.scrollLeft = 30 * THUMB_ITEM_WIDTH; // far window (items ~27..34)
      el.dispatchEvent(new Event("scroll")); // rAF re-render (epoch bumps) + fresh settle
      await new Promise((r) => setTimeout(r, 80)); // rAF + debounce + auto-drop of stale jobs
      // The persistent chain must keep filling: items beyond the NEW window are requested.
      expect(issuedItems.some((i) => i >= 35), `fill must CONTINUE past the window change — no items beyond the new window were requested (got: ${[...new Set(issuedItems)]})`).toBe(true);
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("paints filled items instantly when the user scrolls into them — no request", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: async (item) => { seen.push(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1); return `test://thumb-${item?.name}`; },
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(30), 0);
      el.scrollLeft = 10 * THUMB_ITEM_WIDTH; // window ~[7..15]
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 80)); // visible batch + fill complete
      const callsBefore = seen.length;
      expect(seen).toContain(15); // filled — beyond the rendered window [7..14]
      // Now scroll into the filled position — element must paint from cache, not a request.
      el.scrollLeft = 15 * THUMB_ITEM_WIDTH; // window ~[13..19] — includes the filled item
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) — window changes again after this
      await new Promise((r) => setTimeout(r, 80));
      const newCalls = seen.slice(callsBefore); // nothing re-requested for the filled index 15
      expect(newCalls).not.toContain(15);
      const img = [...root.querySelectorAll(".thumb .thumb-img")].find((i) => i.getAttribute("src") === "test://thumb-img16.jpg"); // item index 15 → img16.jpg
      expect(img, "filled element must paint from the cache without a request").toBeTruthy();
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("re-requests a stale in-flight item when the user scrolls back to it (fresh job)", async () => {
    // The lost-item bug: an item still pending from a OLD epoch (e.g. the worker is
    // slow — debug builds) must get a FRESH job when it enters the window, otherwise
    // its stale job is dropped as superseded and it never generates — even though
    // it is visible. Scroll back to an in-flight item → a fresh current-epoch request fires.
    const calls = []; // [index, epoch] in call order
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: (item, epoch) => { calls.push([Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1, epoch]); return new Promise(() => {}); }, // never resolves — keeps it in flight
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(30), 0); // window [0..4] — items 0..4 pending (epoch 1)
      await new Promise((r) => setTimeout(r, 40)); // settle fires → batch [0..4] in flight
      expect(calls.map((c) => c[0])).toContain(1); // item 1 is in flight
      const firstEpochForItem1 = calls.find((c) => c[0] === 1)?.[1];
      // Scroll away (window [~10..17]) then back — item 1 stays in flight the whole time.
      el.scrollLeft = 10 * THUMB_ITEM_WIDTH; // far window
      el.dispatchEvent(new Event("scroll")); // rAF re-render + fresh settle (new epoch)
      await new Promise((r) => setTimeout(r, 60)); // the far window's batch fires
      el.scrollLeft = 0; // scroll back — item 1 is in the window again
      el.dispatchEvent(new Event("scroll")); // rAF re-render + fresh settle (newer epoch)
      await new Promise((r) => setTimeout(r, 60));
      const item1Calls = calls.filter((c) => c[0] === 1);
      expect(item1Calls.length, "the in-flight item must be re-requested with a fresh epoch").toBeGreaterThanOrEqual(2);
      const lastEpochForItem1 = item1Calls[item1Calls.length - 1][1];
      expect(lastEpochForItem1, "the fresh request must carry the current epoch").toBeGreaterThan(firstEpochForItem1);
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("does not fill after the strip is destroyed", async () => {
    const resolvers = new Map(); // index -> resolve fn, populated at request time
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: (item) => new Promise((r) => resolvers.set(Number(String(item?.name ?? "").match(/img(\d+)/)?.[1] ?? "?") - 1, r)),
      });
      const el = root.querySelector(".thumb-strip");
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 }); // exactly two items
      strip.setItems(items(30), 0); // window [0..4]
      await new Promise((r) => setTimeout(r, 30)); // visible batch fired (items 0..4 pending)
      expect(resolvers.size).toBeGreaterThan(0);
      // Resolve the batch — its allSettled chain is about to run, then destroy before it can.
      for (const r of resolvers.values()) r("test://thumb");
      strip.destroy(); // fill must never fire after this point
      await new Promise((r) => setTimeout(r, 40));
      const indices = [...resolvers.keys()]; // no fill may have been requested
      expect(indices.every((i) => i <= 4), `destroyed strip must not fill (got: ${indices})`).toBe(true);
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("bumps the epoch on every window change (requests carry a fresh one)", async () => {
    // A window change must bump the epoch — requests fired after it carry a NEWER one.
    // Resolution is delayed (~25 ms) so the fill stays in flight when we scroll.
    const seenEpochs = []; // epochs at request time, in call order
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 5,
        resolveThumbUrl: (item, epoch) => { seenEpochs.push(epoch); return new Promise((r) => setTimeout(() => r("test://thumb"), 25)); },
      });
      strip.setItems(items(1000), 0); // window [0..4] (scrollLeft = 0)
      await new Promise((r) => setTimeout(r, 30)); // settle → batch + fill pass fire (in flight)
      const el = root.querySelector(".thumb-strip");
      const callsAfterOpen = seenEpochs.length;
      expect(callsAfterOpen).toBeGreaterThan(0); // first window fired requests
      expect(callsAfterOpen, "the list must not be fully filled before the scroll").toBeLessThan(1000);
      // Change the window — new indexes must get fresh requests carrying a NEW epoch.
      el.scrollLeft = 5000; // window ~[41..47] — far from the first batch
      el.dispatchEvent(new Event("scroll")); // rAF re-render + fresh settle
      await new Promise((r) => setTimeout(r, 40)); // settle → requests for the new window fire
      expect(seenEpochs.length).toBeGreaterThan(callsAfterOpen); // new requests fired
      const firstEpoch = seenEpochs[0];
      const lastEpoch = seenEpochs[seenEpochs.length - 1];
      expect(typeof lastEpoch).toBe("number");
      expect(lastEpoch).toBeGreaterThan(firstEpoch); // epoch grows across window changes
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("fires requests viewport-visible first, then margin items (ascending)", async () => {
    const seen = [];
    let strip = null;
    try {
      strip = createThumbnailStrip(root, {
        requestDebounceMs: 60, // long enough that the initial window never settles — deterministic
        resolveThumbUrl: async (item) => { seen.push(item?.name ?? "?"); return "test://thumb"; },
      });
      const el = root.querySelector(".thumb-strip");
      // Mock a real viewport: 224 px = exactly two items visible, scroll to the
      // middle of a 1000-item list so only indexes ~497–504 are rendered.
      Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 });
      strip.setItems(items(1000), 500); // window [0..4] initially (scrollLeft=0) — never settles below
      el.scrollLeft = 500 * THUMB_ITEM_WIDTH; // jump the window to ~index 500
      el.dispatchEvent(new Event("scroll")); // rAF re-render (~16 ms) → window [497..504]
      await new Promise((r) => setTimeout(r, 120)); // let rAF + settle fire
      expect(seen[0]).toBe("img501.jpg"); // index 500 — first viewport-visible item (ascending)
      expect(seen[1]).toBe("img502.jpg"); // index 501 — second visible item
      const margin = seen.filter((n) => !["img501.jpg", "img502.jpg"].includes(n));
      expect(margin[0]).toBe("img498.jpg"); // index 497 — first margin item, after the visible ones
    } finally {
      if (strip) strip.destroy();
    }
  });

  it("coalesces window-resize events through the rAF path (no synchronous render)", async () => {
    const rafSpy = vi.spyOn(window, "requestAnimationFrame");
    const strip = createThumbnailStrip(root, { resolveThumbUrl: async () => null });
    strip.setItems(items(10), 0);
    const before = rafSpy.mock.calls.length;

    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    window.dispatchEvent(new Event("resize"));
    expect(rafSpy.mock.calls.length - before).toBeLessThanOrEqual(1);

    await new Promise((r) => setTimeout(r, 30));
    rafSpy.mockRestore();
    strip.destroy();
  });

  it("continues the epoch across strips — a new strip is never below the backend watermark (PT-13)", async () => {
    // The backend's epoch watermark is process-wide and never decreases: any job
    // whose epoch is below it is dropped as stale at pop time. A NEW strip must
    // therefore CONTINUE the epoch from the previous strip — restarting at 1
    // would get its first requests dropped as stale and (marked permanently
    // failed) never generate: dropping a single image after browsing a folder
    // left the thumbnail bar empty, while multi-image lists recovered by
    // scrolling (which bumps the epoch past the watermark).
    let watermark = 0; // the backend's max_epoch — mirrors the worker's watermark
    const resolve = async (item, epoch) => {
      if (typeof epoch === "number" && epoch > 0) {
        if (epoch < watermark) return null; // dropped at pop time — superseded
        watermark = epoch;
      }
      await new Promise((r) => setTimeout(r, 40)); // slow worker — the fill stays in flight
      return "data:image/jpeg;base64,AAAA";
    };

    // First view: browse a folder — the visible batch is in flight (epoch 1,
    // slow) when the user scrolls; the re-render bumps the epoch and the new
    // window's items fire requests at that newer epoch — the watermark climbs.
    let strip = createThumbnailStrip(root, { requestDebounceMs: 5, resolveThumbUrl: resolve });
    const el = root.querySelector(".thumb-strip");
    Object.defineProperty(el, "clientWidth", { configurable: true, get: () => 224 });
    strip.setItems(items(30), 0);
    await new Promise((r) => setTimeout(r, 10)); // the debounce fired — batch [0..4] in flight
    el.scrollLeft = 10 * THUMB_ITEM_WIDTH;
    el.dispatchEvent(new Event("scroll")); // re-render (~16 ms) → newer epoch → fresh settle
    await new Promise((r) => setTimeout(r, 100)); // rAF + settle → requests at the newer epoch
    expect(watermark, "the first view must push the watermark past 1").toBeGreaterThan(1);
    strip.destroy();

    // Second view: drop a SINGLE image — a brand-new strip on the same process.
    strip = createThumbnailStrip(root, { requestDebounceMs: 5, resolveThumbUrl: resolve });
    strip.setItems(items(1), 0);
    await new Promise((r) => setTimeout(r, 60));
    const img = root.querySelector(".thumb .thumb-img");
    expect(
      img?.getAttribute("src"),
      "the single image's thumbnail must paint — its request must not be dropped as stale"
    ).toBe("data:image/jpeg;base64,AAAA");
    strip.destroy();
  });
});
