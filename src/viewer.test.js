import { describe, it, expect, beforeEach, vi } from "vitest";

/** jsdom has no layout — stub the rendered width for slide-distance math. */
function stubWidth(el, value) {
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => value });
}
/** The wrapper carries the rendered size (explicit px) — assert on it, not img.style. */
function wrapOf(root) {
  return root.querySelector(".viewer-image-wrap");
}
import {
  MIN_ZOOM,
  MAX_ZOOM_PERCENT,
  MAX_RENDERED_LAYER_PX,
  maxRenderedScale,
  maxZoomFor,
  clampPan,
  anchoredPan,
  fitScale,
  effectiveFitScale,
  clampZoom,
  zoomIn,
  zoomOut,
  createViewer,
} from "./viewer.js";

describe("fitScale", () => {
  it("fits the image inside the stage, preserving aspect ratio", () => {
    expect(fitScale(800, 600, 1600, 1200)).toBeCloseTo(0.5);
    expect(fitScale(100, 100, 50, 50)).toBeCloseTo(2);
  });

  it("never returns 0 or NaN for degenerate input", () => {
    expect(fitScale(0, 100, 100, 100)).toBe(1);
    expect(fitScale(100, 0, 100, 100)).toBe(1);
    expect(fitScale(100, 100, 0, 100)).toBe(1);
    expect(fitScale(100, 100, 100, 0)).toBe(1);
    expect(fitScale(NaN, 100, 100, 100)).toBe(1);
    expect(fitScale(100, 100, 100, NaN)).toBe(1);
  });
});

describe("effectiveFitScale", () => {
  it("is the raw contain scale for images larger than the stage", () => {
    expect(effectiveFitScale(800, 600, 1600, 1200)).toBeCloseTo(0.5);
    expect(effectiveFitScale(800, 600, 6000, 4000)).toBeCloseTo(0.1333, 3);
  });

  it("never exceeds 1 — a small image is shown at its natural size", () => {
    expect(effectiveFitScale(800, 600, 400, 300)).toBe(1);
    expect(effectiveFitScale(800, 600, 50, 50)).toBe(1);
    expect(effectiveFitScale(100, 100, 50, 50)).toBe(1);
  });
});

describe("maxRenderedScale / maxZoomFor", () => {
  it("caps the rendered scale at 1600% when the layer cap is not binding", () => {
    // 500px-wide image: layer cap 8192/500 = 16.384 > 16 — the percent cap wins.
    expect(maxRenderedScale(500, 400, 1)).toBe(MAX_ZOOM_PERCENT);
    expect(maxRenderedScale(512, 512, 1)).toBeCloseTo(16);
  });

  it("caps the rendered scale at the 8192px layer boundary for large images", () => {
    // 4000px-wide image: 8192/4000 = 2.048 — below the 1600% cap.
    expect(maxRenderedScale(4000, 3000, 1)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 4000);
    // The longest axis decides the layer size.
    expect(maxRenderedScale(3000, 8000, 1)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 8000);
  });

  it("scales the layer cap with the device pixel ratio", () => {
    // HiDPI: the layer's device pixels are what WebKit rasterizes.
    expect(maxRenderedScale(4000, 3000, 2)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 8000);
    expect(maxRenderedScale(1000, 1000, 2)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 2000);
    // Invalid DPR falls back to 1.
    expect(maxRenderedScale(4000, 3000, 0)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 4000);
    expect(maxRenderedScale(4000, 3000, NaN)).toBeCloseTo(MAX_RENDERED_LAYER_PX / 4000);
  });

  it("returns the percent cap for degenerate natural sizes", () => {
    expect(maxRenderedScale(0, 0, 1)).toBe(MAX_ZOOM_PERCENT);
    expect(maxRenderedScale(NaN, 100, 1)).toBe(MAX_ZOOM_PERCENT);
  });

  it("converts the rendered-scale cap through the fit into a zoom multiplier", () => {
    // fit 0.5 with a 4000px image: max scale 2.048 → max zoom 4.096.
    expect(maxZoomFor(0.5, 4000, 3000, 1)).toBeCloseTo((MAX_RENDERED_LAYER_PX / 4000) / 0.5);
    // fit 1 (small image): the 1600% cap applies directly.
    expect(maxZoomFor(1, 400, 300, 1)).toBe(MAX_ZOOM_PERCENT);
    // Never below MIN_ZOOM — fit itself stays reachable.
    expect(maxZoomFor(1000, 1, 1, 1)).toBe(MIN_ZOOM);
    // Degenerate fit falls back to fit = 1.
    expect(maxZoomFor(0, 400, 300, 1)).toBe(MAX_ZOOM_PERCENT);
  });
});

describe("clampZoom / zoomIn / zoomOut", () => {
  it("clamps into [MIN_ZOOM, max]", () => {
    expect(clampZoom(1, 10)).toBe(1);
    expect(clampZoom(0.01, 10)).toBe(MIN_ZOOM);
    expect(clampZoom(50, 10)).toBe(10);
    expect(clampZoom(NaN, 10)).toBe(1);
  });

  it("falls back to the percent cap when the max is missing or invalid", () => {
    expect(clampZoom(50)).toBe(MAX_ZOOM_PERCENT);
    expect(clampZoom(50, NaN)).toBe(MAX_ZOOM_PERCENT);
    expect(clampZoom(50, 0)).toBe(MAX_ZOOM_PERCENT);
    expect(clampZoom(50, MIN_ZOOM)).toBe(MAX_ZOOM_PERCENT);
  });

  it("zoomIn and zoomOut step by 1.25x", () => {
    expect(zoomIn(1, 10)).toBeCloseTo(1.25);
    expect(zoomOut(1, 10)).toBeCloseTo(0.8);
  });

  it("zoomIn/zoomOut respect the clamp", () => {
    expect(zoomIn(10, 10)).toBe(10);
    expect(zoomOut(MIN_ZOOM, 10)).toBe(MIN_ZOOM);
  });
});

describe("createViewer", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  it("renders the viewer markup", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    expect(root.querySelector(".viewer")).toBeTruthy();
    expect(root.querySelector(".viewer-stage")).toBeTruthy();
    expect(root.querySelector(".viewer-image")).toBeTruthy();
    expect(root.querySelector(".viewer-arrow-prev")).toBeTruthy();
    expect(root.querySelector(".viewer-arrow-next")).toBeTruthy();
    expect(root.querySelector(".viewer-counter")).toBeTruthy();
    expect(root.querySelector(".viewer-name")).toBeTruthy();
    expect(root.querySelector(".viewer-btn.viewer-zoom-in")).toBeTruthy();
    expect(root.querySelector(".viewer-btn.viewer-zoom-out")).toBeTruthy();
    expect(root.querySelector("button.viewer-zoom-percent")).toBeTruthy();
    expect(root.querySelector(".viewer-zoom")).toBeTruthy();
    expect(root.querySelector(".viewer-fit")).toBeNull(); // the fit button is gone — percent toggles instead
    expect(root.querySelector(".viewer-btn.viewer-slideshow")).toBeNull();
    expect(root.querySelector(".viewer-btn.viewer-fullscreen")).toBeTruthy();
    viewer.destroy();
  });

  it("setItem updates the image source, counter and name", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem(
      { path: "/photos/a.jpg", name: "a.jpg" },
      { index: 2, total: 5 },
    );

    const img = root.querySelector(".viewer-image");
    expect(img.getAttribute("src")).toBe("test:///photos/a.jpg");
    expect(img.alt).toBe("a.jpg");
    expect(root.querySelector(".viewer-counter").textContent).toBe("3 / 5");
    expect(root.querySelector(".viewer-name").textContent).toBe("a.jpg");
    viewer.destroy();
  });

  it("setItem with null clears the image and counter", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem(null, { index: 0, total: 0 });
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBeNull();
    expect(root.querySelector(".viewer-counter").textContent).toBe("");
    viewer.destroy();
  });

  // --- async toUrl resolution (HEIC transcode, PT-23) ---------------------

  const flush = () => new Promise((r) => setTimeout(r, 0));

  it("resolves an async toUrl before setting the src", async () => {
    const viewer = createViewer(root, {
      toUrl: async (p) => `test://cached/${p.split("/").pop()}`,
    });
    viewer.setItem({ path: "/photos/a.heic", name: "a.heic" }, { index: 0, total: 1 });
    const img = root.querySelector(".viewer-image");
    // The async resolution has not run yet — nothing is set synchronously.
    expect(img.getAttribute("src")).toBeNull();
    await flush();
    expect(img.getAttribute("src")).toBe("test://cached/a.heic");
    viewer.destroy();
  });

  it("surfaces a null async toUrl through onError without setting the src", async () => {
    const onError = vi.fn();
    const viewer = createViewer(root, { toUrl: async () => null, onError });
    viewer.setItem({ path: "/photos/a.heic", name: "a.heic" }, { index: 0, total: 1 });
    await flush();
    const img = root.querySelector(".viewer-image");
    expect(img.getAttribute("src")).toBeNull();
    expect(onError).toHaveBeenCalledWith("a.heic");
    viewer.destroy();
  });

  it("surfaces a rejected async toUrl through onError", async () => {
    const onError = vi.fn();
    const viewer = createViewer(root, {
      toUrl: async () => {
        throw new Error("decode failed");
      },
      onError,
    });
    viewer.setItem({ path: "/photos/a.heic", name: "a.heic" }, { index: 0, total: 1 });
    await flush();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBeNull();
    expect(onError).toHaveBeenCalledWith("a.heic");
    viewer.destroy();
  });

  it("drops a stale async toUrl resolution when a newer item took over", async () => {
    let resolveSlow = null;
    const viewer = createViewer(root, {
      toUrl: (p) =>
        p === "/photos/slow.heic"
          ? new Promise((resolve) => {
              resolveSlow = resolve;
            })
          : `test://${p}`,
    });
    viewer.setItem({ path: "/photos/slow.heic", name: "slow.heic" }, { index: 0, total: 2 });
    viewer.setItem({ path: "/photos/fast.jpg", name: "fast.jpg" }, { index: 1, total: 2 });
    const img = root.querySelector(".viewer-image");
    // The sync converter put fast.jpg on screen immediately.
    expect(img.getAttribute("src")).toBe("test:///photos/fast.jpg");
    // The slow HEIC resolution arrives late — it must not clobber fast.jpg.
    resolveSlow("test://stale.heic");
    await flush();
    expect(img.getAttribute("src")).toBe("test:///photos/fast.jpg");
    viewer.destroy();
  });

  it("setSlideshow updates the transition flag without a button (footer has none)", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    // The browsing footer has no slideshow button — the flag is pure internal
    // state (it gates the animated swap), so it must not throw or touch the DOM.
    expect(() => viewer.setSlideshow(true)).not.toThrow();
    expect(root.querySelector(".viewer-slideshow")).toBeNull();
    expect(() => viewer.setSlideshow(false)).not.toThrow();
    expect(root.querySelector(".viewer-slideshow")).toBeNull();
    viewer.destroy();
  });

  it("hides the image before the swap and reveals it on load (fade)", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "fade",
    });
    viewer.setSlideshow(true);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });

    const img = root.querySelector(".viewer-image");
    // The swap snaps the image to the entry state (hidden) while it loads.
    expect(img.classList.contains("is-entering")).toBe(true);
    expect(img.style.getPropertyValue("--transition-duration")).toBe("0.5s");

    // A synthetic load event runs the enter phase: the image is revealed.
    img.dispatchEvent(new Event("load"));
    expect(img.classList.contains("is-entering")).toBe(false);
    viewer.destroy();
  });

  it("creates a stacked leaving image on an item change", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "fade",
    });
    viewer.setSlideshow(true);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    root.querySelector(".viewer-image").dispatchEvent(new Event("load"));

    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2 });
    const exit = root.querySelector(".viewer-image-exit");
    expect(exit).toBeTruthy();
    expect(exit.getAttribute("src")).toBe("test:///photos/a.jpg");
    // The leaving image is behind the main image (the new image slides in on top).
    const img = root.querySelector(".viewer-image");
    expect(exit.nextElementSibling?.classList.contains("viewer-image-wrap")).toBe(true);
    expect(exit.nextElementSibling?.contains(img)).toBe(true);
    expect(img.classList.contains("is-entering")).toBe(true);

    img.dispatchEvent(new Event("load"));
    expect(exit.classList.contains("is-leaving")).toBe(true);
    viewer.destroy();
  });

  it("does not create a leaving image when the item is unchanged", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "fade",
    });
    viewer.setSlideshow(true);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    root.querySelector(".viewer-image").dispatchEvent(new Event("load"));

    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    expect(root.querySelector(".viewer-image-exit")).toBeNull();
    expect(root.querySelector(".viewer-image").classList.contains("is-entering")).toBe(false);
    viewer.destroy();
  });

  it("does not animate the swap outside slideshow mode", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "fade",
    });
    viewer.setSlideshow(false);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });

    const img = root.querySelector(".viewer-image");
    expect(img.classList.contains("is-entering")).toBe(false);
    expect(root.querySelector(".viewer-image-exit")).toBeNull();
    viewer.destroy();
  });

  it("does not animate with the simple transition", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "simple",
    });
    viewer.setSlideshow(true);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });

    expect(root.querySelector(".viewer-image").classList.contains("is-entering")).toBe(false);
    viewer.destroy();
  });

  it("slides the image in from the right on next (slide)", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "slide",
    });
    viewer.setSlideshow(true);
    const stage = root.querySelector(".viewer-stage");
    const img = root.querySelector(".viewer-image");
    // 1280px stage, 400px image → the image enters from the stage's right edge.
    stubWidth(stage, 1280);
    stubWidth(img, 400);

    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    img.dispatchEvent(new Event("load"));

    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2, direction: "next" });
    const exit = root.querySelector(".viewer-image-exit");
    // Entry side (next): the new image enters from the right (edge of the stage).
    expect(img.style.getPropertyValue("--slide-enter")).toBe("840px");
    expect(img.style.getPropertyValue("--enter-opacity")).toBe("1");
    // Exit side (next): the old image slides out to the left.
    expect(exit.style.getPropertyValue("--slide-exit")).toBe("-840px");
    expect(exit.style.getPropertyValue("--exit-opacity")).toBe("1");

    img.dispatchEvent(new Event("load"));
    expect(img.classList.contains("is-entering")).toBe(false);
    expect(exit.classList.contains("is-leaving")).toBe(true);
    viewer.destroy();
  });

  it("slides the image in from the left on prev (slide)", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "slide",
    });
    viewer.setSlideshow(true);
    const stage = root.querySelector(".viewer-stage");
    const img = root.querySelector(".viewer-image");
    stubWidth(stage, 1280);
    stubWidth(img, 400);

    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    img.dispatchEvent(new Event("load"));

    viewer.setItem(
      { path: "/photos/b.jpg", name: "b.jpg" },
      { index: 1, total: 2, direction: "prev" },
    );
    const exit = root.querySelector(".viewer-image-exit");
    // Entry side (prev): the new image enters from the left.
    expect(img.style.getPropertyValue("--slide-enter")).toBe("-840px");
    // Exit side (prev): the old image slides out to the right.
    expect(exit.style.getPropertyValue("--slide-exit")).toBe("840px");
    viewer.destroy();
  });

  it("setTransition updates the mode and falls back on unknown values", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, transition: "simple" });
    viewer.setSlideshow(true);
    viewer.setTransition("slide");
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    expect(root.querySelector(".viewer-image").classList.contains("is-entering")).toBe(true);

    viewer.setTransition("bogus");
    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2 });
    // Falls back to "simple" — no animation.
    expect(root.querySelector(".viewer-image").classList.contains("is-entering")).toBe(false);
    viewer.destroy();
  });

  // PT-8 regression: a slide swap leaves --slide-enter / --enter-opacity on
  // the img — switching slide → fade mid-slideshow must not keep the stale
  // slide entry state (the new image used to still slide in at full opacity).
  it("slide → fade mid-slideshow drops the stale slide entry state", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, transition: "slide" });
    viewer.setSlideshow(true);
    stubWidth(root.querySelector(".viewer-stage"), 1280);
    stubWidth(root.querySelector(".viewer-image"), 400);
    const img = root.querySelector(".viewer-image");

    // One slide swap — it sets --slide-enter / --enter-opacity on the img.
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 3 });
    img.dispatchEvent(new Event("load"));
    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 3, direction: "next" });
    img.dispatchEvent(new Event("load"));
    expect(img.style.getPropertyValue("--slide-enter")).not.toBe("");

    // Switch to fade and swap again — the entry state must be a pure fade.
    viewer.setTransition("fade");
    viewer.setItem({ path: "/photos/c.jpg", name: "c.jpg" }, { index: 2, total: 3, direction: "next" });
    expect(img.classList.contains("is-entering")).toBe(true);
    expect(img.style.getPropertyValue("--slide-enter")).toBe("");
    expect(img.style.getPropertyValue("--enter-opacity")).toBe("");
    expect(img.style.getPropertyValue("--transition-duration")).toBe("0.5s");
    const exit = root.querySelector(".viewer-image-exit");
    expect(exit).toBeTruthy();
    expect(exit.style.getPropertyValue("--slide-exit")).toBe("");
    expect(exit.style.getPropertyValue("--exit-opacity")).toBe("");

    // Load completes the fade: the image is revealed, the clone leaves.
    img.dispatchEvent(new Event("load"));
    expect(img.classList.contains("is-entering")).toBe(false);
    expect(exit.classList.contains("is-leaving")).toBe(true);
    viewer.destroy();
  });

  // The full switch matrix (PT-8): every from → to pair must apply the
  // target mode's entry state on the next swap — no state may leak from the
  // previous mode.
  const SWITCH_PAIRS = [];
  for (const from of ["simple", "fade", "slide"]) {
    for (const to of ["simple", "fade", "slide"]) {
      if (from !== to) SWITCH_PAIRS.push([from, to]);
    }
  }
  it.each(SWITCH_PAIRS)("switching %s → %s mid-slideshow applies the target mode's entry state", (from, to) => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, transition: from });
    viewer.setSlideshow(true);
    stubWidth(root.querySelector(".viewer-stage"), 1280);
    stubWidth(root.querySelector(".viewer-image"), 400);
    const img = root.querySelector(".viewer-image");

    // Two swaps in the source mode — the second one leaves that mode's
    // entry state behind on the img / exit clone.
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 3 });
    img.dispatchEvent(new Event("load"));
    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 3, direction: "next" });
    img.dispatchEvent(new Event("load"));

    // Switch the mode and swap again — the entry state is re-derived.
    viewer.setTransition(to);
    viewer.setItem({ path: "/photos/c.jpg", name: "c.jpg" }, { index: 2, total: 3, direction: "next" });

    const exit = root.querySelector(".viewer-image-exit");
    if (to === "simple") {
      expect(img.classList.contains("is-entering")).toBe(false);
      expect(img.style.getPropertyValue("--slide-enter")).toBe("");
      expect(img.style.getPropertyValue("--enter-opacity")).toBe("");
      expect(img.style.getPropertyValue("--transition-duration")).toBe("");
      expect(exit).toBeNull();
    } else if (to === "fade") {
      expect(img.classList.contains("is-entering")).toBe(true);
      // Pure fade entry: no slide offset, no forced opacity — the CSS
      // defaults (translateX(0), opacity 0) drive the animation.
      expect(img.style.getPropertyValue("--slide-enter")).toBe("");
      expect(img.style.getPropertyValue("--enter-opacity")).toBe("");
      expect(img.style.getPropertyValue("--transition-duration")).toBe("0.5s");
      expect(exit).toBeTruthy();
      expect(exit.style.getPropertyValue("--slide-exit")).toBe("");
      expect(exit.style.getPropertyValue("--exit-opacity")).toBe("");
    } else {
      expect(img.classList.contains("is-entering")).toBe(true);
      // next → the new image enters from the right edge, the old one exits left.
      expect(img.style.getPropertyValue("--slide-enter")).toBe("840px");
      expect(img.style.getPropertyValue("--enter-opacity")).toBe("1");
      expect(exit).toBeTruthy();
      expect(exit.style.getPropertyValue("--slide-exit")).toBe("-840px");
      expect(exit.style.getPropertyValue("--exit-opacity")).toBe("1");
    }
    viewer.destroy();
  });

  it("setTransitionDuration updates the CSS variable and falls back on invalid values", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, transition: "fade" });
    viewer.setTransitionDuration(800);
    expect(root.querySelector(".viewer-image").style.getPropertyValue("--transition-duration")).toBe("0.8s");

    viewer.setTransitionDuration("bogus");
    viewer.setTransitionDuration(-5);
    expect(root.querySelector(".viewer-image").style.getPropertyValue("--transition-duration")).toBe("0.5s");
    viewer.destroy();
  });

  it("removes the leaving image after the transition duration", () => {
    vi.useFakeTimers();
    try {
      const viewer = createViewer(root, {
        toUrl: (p) => `test://${p}`,
        transition: "fade",
        transitionDurationMs: 300,
      });
      viewer.setSlideshow(true);
      viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
      root.querySelector(".viewer-image").dispatchEvent(new Event("load"));

      viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2 });
      root.querySelector(".viewer-image").dispatchEvent(new Event("load"));
      expect(root.querySelector(".viewer-image-exit")).toBeTruthy();

      vi.advanceTimersByTime(400);
      expect(root.querySelector(".viewer-image-exit")).toBeNull();
      viewer.destroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clears the leaving image on error", () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      transition: "fade",
    });
    viewer.setSlideshow(true);
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    root.querySelector(".viewer-image").dispatchEvent(new Event("load"));

    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2 });
    expect(root.querySelector(".viewer-image-exit")).toBeTruthy();

    const img = root.querySelector(".viewer-image");
    expect(img.classList.contains("is-entering")).toBe(true);
    img.dispatchEvent(new Event("error"));
    expect(img.classList.contains("is-entering")).toBe(false);
    expect(root.querySelector(".viewer-image-exit")).toBeNull();
    viewer.destroy();
  });

  it("renders the control buttons as SVG icons", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    expect(root.querySelector(".viewer-zoom-out").innerHTML).toContain('data-icon="minus"');
    expect(root.querySelector(".viewer-zoom-in").innerHTML).toContain('data-icon="plus"');
    expect(root.querySelector(".viewer-fullscreen").innerHTML).toContain('data-icon="fullscreen"');
    expect(root.querySelector(".viewer-settings").innerHTML).toContain('data-icon="settings"');
    expect(root.querySelector(".viewer-arrow-prev").innerHTML).toContain('data-icon="prev"');
    expect(root.querySelector(".viewer-arrow-next").innerHTML).toContain('data-icon="next"');
    viewer.destroy();
  });

  it("renders the fullscreen button with the initial state", () => {
    const normal = createViewer(root, { toUrl: (p) => `test://${p}` });
    const btn = root.querySelector(".viewer-fullscreen");
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.getAttribute("aria-label")).toBe("Toggle fullscreen");
    normal.destroy();

    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
    const full = createViewer(root, { toUrl: (p) => `test://${p}`, fullscreen: true });
    expect(root.querySelector(".viewer-fullscreen").innerHTML).toContain('data-icon="exit-fullscreen"');
    expect(root.querySelector(".viewer-fullscreen").getAttribute("aria-pressed")).toBe("true");
    expect(root.querySelector(".viewer-fullscreen").getAttribute("aria-label")).toBe("Exit fullscreen");
    full.destroy();
  });

  it("renders the home button in the topbar", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const topbar = root.querySelector(".viewer-topbar");
    expect(topbar).toBeTruthy();
    const homeBtn = root.querySelector(".viewer-home");
    expect(homeBtn).toBeTruthy();
    expect(homeBtn.innerHTML).toContain('data-icon="home"');
    expect(homeBtn.getAttribute("aria-label")).toBe("Unload images");
    expect(homeBtn.title).toBe("Unload images (Ctrl/Cmd+Backspace)");
    viewer.destroy();
  });

  it("wires the home button to onUnload", () => {
    let calls = 0;
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      onUnload: () => { calls += 1; },
    });
    root.querySelector(".viewer-home").click();
    expect(calls).toBe(1);
    viewer.destroy();
  });

  it("renders the theme quick-cycle button with the initial theme", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, theme: "light" });
    const btn = root.querySelector(".viewer-theme");
    expect(btn.innerHTML).toContain('data-icon="light"');
    expect(btn.getAttribute("title")).toBe("Theme: Light — click to switch to Dark");
    viewer.destroy();
  });

  it("defaults the theme button to the system theme", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const btn = root.querySelector(".viewer-theme");
    expect(btn.innerHTML).toContain('data-icon="system"');
    expect(btn.getAttribute("title")).toBe("Theme: System — click to switch to Light");
    viewer.destroy();
  });

  it("wires the theme button to onToggleTheme", () => {
    let themeCalls = 0;
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      onToggleTheme: () => { themeCalls += 1; },
    });
    root.querySelector(".viewer-theme").click();
    expect(themeCalls).toBe(1);
    viewer.destroy();
  });

  it("setTheme reflects the new theme on the button", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setTheme("dark");
    const btn = root.querySelector(".viewer-theme");
    expect(btn.innerHTML).toContain('data-icon="dark"');
    expect(btn.getAttribute("title")).toBe("Theme: Dark — click to switch to System");
    expect(btn.getAttribute("aria-label")).toBe("Theme: Dark — click to switch to System");
    viewer.destroy();
  });

  it("wires the settings button to the onSettings callback", () => {
    let settingsCalls = 0;
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      onSettings: () => { settingsCalls += 1; },
    });
    const btn = root.querySelector(".viewer-settings");
    expect(btn).toBeTruthy();
    btn.click();
    expect(settingsCalls).toBe(1);
    viewer.destroy();
  });

  it("wires the arrow buttons to the onPrev/onNext callbacks", () => {
    let prevCalls = 0;
    let nextCalls = 0;
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      onPrev: () => { prevCalls += 1; },
      onNext: () => { nextCalls += 1; },
    });
    root.querySelector(".viewer-arrow-prev").click();
    root.querySelector(".viewer-arrow-next").click();
    expect(prevCalls).toBe(1);
    expect(nextCalls).toBe(1);
    viewer.destroy();
  });

  it("wires the zoom buttons to the zoom state", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    expect(viewer.getZoom()).toBe(1);
    root.querySelector(".viewer-zoom-in").click();
    expect(viewer.getZoom()).toBeCloseTo(1.25);
    root.querySelector(".viewer-zoom-out").click();
    expect(viewer.getZoom()).toBeCloseTo(1);
    viewer.destroy();
  });

  it("wires the percent button to the toggle-zoom-level behavior", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    expect(viewer.getZoom()).toBe(1); // fit: 800x600 stage, 1600x1200 image → fit = 0.5
    const percentBtn = root.querySelector("button.viewer-zoom-percent");
    expect(percentBtn.textContent).toBe("50%"); // fit: 0.5 * 1 rendered

    percentBtn.click(); // at fit → original (100%)
    expect(viewer.getZoom()).toBeCloseTo(2); // 100% → zoom = 1 / fit
    expect(wrapOf(root).style.width).toBe("1600px"); // rendered at its natural size
    expect(percentBtn.textContent).toBe("100%"); // and the button reads 1:1 rendered scale

    percentBtn.click(); // at original → fit
    expect(viewer.getZoom()).toBe(1);
    expect(wrapOf(root).style.width).toBe("800px"); // back to fit: contain-fitted, centered
    expect(percentBtn.textContent).toBe("50%");
    viewer.destroy();
  });

  it("zoomIn/zoomOut/zoomFit methods drive the zoom state", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.zoomIn();
    expect(viewer.getZoom()).toBeCloseTo(1.25);
    viewer.zoomOut();
    expect(viewer.getZoom()).toBeCloseTo(1);
    viewer.zoomIn();
    viewer.zoomIn();
    viewer.zoomFit();
    expect(viewer.getZoom()).toBe(1);
    viewer.destroy();
  });

  it("zoomOriginal renders the image at its natural size (100%)", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    img.dispatchEvent(new Event("load"));

    // Fit: 800x600 stage, 1600x1200 image → fit = 0.5. 100% → zoom = 2.
    viewer.zoomOriginal();
    expect(viewer.getZoom()).toBeCloseTo(2);
    // The image is rendered at its natural size.
    expect(wrapOf(root).style.width).toBe("1600px");
    expect(wrapOf(root).style.height).toBe("1200px");
    viewer.destroy();
  });

  it("zoomOriginal is a no-op until the image has a natural size", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    // No load event — the natural size is unknown.
    viewer.zoomOriginal();
    expect(viewer.getZoom()).toBe(1);
    viewer.destroy();
  });

  it("keeps the zoom when the same item is re-set", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    viewer.zoomIn();
    viewer.zoomIn();
    expect(viewer.getZoom()).toBeCloseTo(1.5625);

    // A re-render with the same item (slideshow play/pause, a setting change)
    // must not snap the zoom back to fit.
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    expect(viewer.getZoom()).toBeCloseTo(1.5625);
    viewer.destroy();
  });

  it("resets the zoom when the item changes", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 2 });
    viewer.zoomIn();
    expect(viewer.getZoom()).toBeCloseTo(1.25);

    viewer.setItem({ path: "/photos/b.jpg", name: "b.jpg" }, { index: 1, total: 2 });
    expect(viewer.getZoom()).toBe(1);
    viewer.destroy();
  });

  it("shows the current zoom as a percentage", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    img.dispatchEvent(new Event("load"));

    // Fit: 800x600 stage, 1600x1200 image → fit = 0.5 → 50%.
    const percent = () => root.querySelector(".viewer-zoom-percent").textContent;
    expect(percent()).toBe("50%");

    viewer.zoomIn();
    expect(percent()).toBe("63%"); // fit * 1.25 = 0.625

    viewer.zoomOriginal();
    expect(percent()).toBe("100%"); // rendered at its natural size
    viewer.destroy();
  });

  it("throws when the root element is missing", () => {
    expect(() => createViewer(null)).toThrow(/Missing viewer root/);
  });
});

describe("toggleZoomLevel (fit/original toggle)", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  function setup() {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    return { viewer, img };
  }

  it("toggles from fit to original (100%) and back", () => {
    const { viewer, img } = setup();
    // Fit: 800x600 stage, 1600x1200 image → fit = 0.5.
    expect(viewer.getZoom()).toBe(1);

    viewer.toggleZoomLevel(); // at fit → original
    expect(viewer.getZoom()).toBeCloseTo(2); // 100% → zoom = 1/0.5
    expect(wrapOf(root).style.width).toBe("1600px"); // rendered at its natural size

    viewer.toggleZoomLevel(); // at original → fit
    expect(viewer.getZoom()).toBe(1);
    expect(wrapOf(root).style.width).toBe("800px"); // back to fit: contain-fitted, centered
    viewer.destroy();
  });

  it("switches to fit first from any other level (zoomed in)", () => {
    const { viewer } = setup();
    viewer.zoomIn(); // zoom 1.25 — not at fit or original
    expect(viewer.getZoom()).toBeCloseTo(1.25);
    viewer.toggleZoomLevel();
    expect(viewer.getZoom()).toBe(1); // → fit
    viewer.destroy();
  });

  it("switches to fit first from any other level (zoomed out)", () => {
    const { viewer } = setup();
    viewer.zoomOut(); // zoom 0.8 — below fit, not at either anchor
    expect(viewer.getZoom()).toBeCloseTo(0.8);
    viewer.toggleZoomLevel();
    expect(viewer.getZoom()).toBe(1); // → fit
    viewer.destroy();
  });

  it("treats a manually stepped zoom that lands at 100% as original (→ fit)", () => {
    const { viewer } = setup();
    // 1 → zoomIn (1.25) ×... build up to exactly the original level: fit 0.5,
    // so zoom = 2 renders at 100% — the same as toggled original.
    viewer.zoomOriginal();
    expect(viewer.getZoom()).toBeCloseTo(2);
    viewer.toggleZoomLevel(); // rendered at 100% → fit, not back to original
    expect(viewer.getZoom()).toBe(1);
    viewer.destroy();
  });

  it("is a no-op while the image has no natural size (same as zoomOriginal)", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    // No load event — the natural size is unknown.
    viewer.toggleZoomLevel();
    expect(viewer.getZoom()).toBe(1); // stayed at fit, did not throw
    viewer.destroy();
  });
});

describe("createViewer (full-size images — no preview pipeline)", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  it("sets the full-size src immediately — no async preview resolution", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    // Synchronous — the full image is set right away, with no preview wait.
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("test:///photos/a.jpg");
    viewer.destroy();
  });

  it("loads the full-size image for every item change (a stale load never applies to the new image)", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const img = root.querySelector(".viewer-image");
    // A load for the OLD item must never teach natural size to the NEW image.
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 4000 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 3000 });
    viewer.setItem({ path: "/photos/first.jpg", name: "first.jpg" }, { index: 0, total: 2 });
    img.dispatchEvent(new Event("load")); // first image loads — natural size is now known
    expect(viewer.getRoot()).toBeTruthy();

    viewer.setItem({ path: "/photos/second.jpg", name: "second.jpg" }, { index: 1, total: 2 });
    const imgAfter = root.querySelector(".viewer-image");
    expect(imgAfter.getAttribute("src")).toBe("test:///photos/second.jpg");
    // The new src is the full-size second image — its load event (the only
    // one that can happen now) will teach the new size. The first image's
    // natural width (4000) is irrelevant to the second.
    imgAfter.dispatchEvent(new Event("load")); // second image loads (same synthetic size here)
    viewer.destroy();
  });

  it("keeps the counter and name immediately — no async preview wait", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 2, total: 5 });
    expect(root.querySelector(".viewer-counter").textContent).toBe("3 / 5");
    expect(root.querySelector(".viewer-name").textContent).toBe("a.jpg");
    viewer.destroy();
  });

  it("zoomOriginal renders at the natural size read off the loaded image", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 6000 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 4000 });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load")); // the full image loads — natural size is known

    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg"); // always full-size
    // Fit: 800x600 stage, 6000x4000 image → fit = 0.1333. 100% → zoom = 7.5.
    viewer.zoomOriginal();
    expect(viewer.getZoom()).toBeCloseTo(7.5, 1);
    expect(wrapOf(root).style.width).toBe("6000px");
    expect(wrapOf(root).style.height).toBe("4000px");
    viewer.destroy();
  });

  it("shows the zoom percent from the loaded image's natural size", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 6000 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 4000 });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load")); // the full image loads — natural size is known

    // Fit: fit = 0.1333 → 13% (the actual rendered scale).
    expect(root.querySelector(".viewer-zoom-percent").textContent).toBe("13%");

    viewer.zoomIn();
    expect(root.querySelector(".viewer-zoom-percent").textContent).toBe("17%"); // 0.1667

    viewer.zoomOriginal();
    expect(root.querySelector(".viewer-zoom-percent").textContent).toBe("100%");
    viewer.destroy();
  });
});

describe("zoom with a small image (never upscaled)", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  function setup(naturalW, naturalH, stage = { width: 800, height: 600 }) {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stageEl = root.querySelector(".viewer-stage");
    Object.defineProperty(stageEl, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: stage.width, height: stage.height }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => naturalW });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => naturalH });
    viewer.setItem({ path: "/photos/small.jpg", name: "small.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    return { viewer, img };
  }

  const percent = () => root.querySelector(".viewer-zoom-percent").textContent;

  it("shows the actual rendered scale in fit mode — never upscaled past 100%", () => {
    const { img } = setup(400, 300);
    expect(percent()).toBe("100%"); // raw fit would be 200% — the image must not upscale
    expect(wrapOf(root).style.width).toBe("400px"); // renders at natural size — never upscaled past 100%
  });

  it("zoomOriginal and zoomFit keep the image at its natural size (100%)", () => {
    const { viewer } = setup(400, 300);
    viewer.zoomOriginal();
    expect(percent()).toBe("100%");
    viewer.zoomFit();
    expect(percent()).toBe("100%");
  });

  it("zoomIn steps above natural size from the fit state (100% → 125%)", () => {
    const { viewer, img } = setup(400, 300);
    viewer.zoomIn();
    expect(percent()).toBe("125%"); // 1 * 1.25 — not the raw (unclamped) fit
    expect(wrapOf(root).style.width).toBe("500px"); // 400 * 1.25 — actually rendered bigger than natural
    expect(viewer.getZoom()).toBeCloseTo(1.25);
  });

  it("zoomOut steps below natural size from the fit state (100% → 80%)", () => {
    const { viewer, img } = setup(400, 300);
    viewer.zoomOut();
    expect(percent()).toBe("80%"); // 1 * 0.8 — not the raw (unclamped) fit
    expect(wrapOf(root).style.width).toBe("320px"); // 400 * 0.8 — smaller than natural, inside the stage
    expect(viewer.getZoom()).toBeCloseTo(0.8);
  });

  it("zoomFit after zooming back to the CSS path (natural size, percent 100%)", () => {
    const { viewer, img } = setup(400, 300);
    viewer.zoomIn();
    expect(percent()).toBe("125%");
    viewer.zoomFit();
    expect(percent()).toBe("100%");
    expect(wrapOf(root).style.width).toBe("400px"); // back to fit — natural size, never upscaled
  });
});

describe("zoom caps — 1600% hard cap and the 8192px layer boundary (PT-12)", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  function setup({ stage = { width: 800, height: 600 }, naturalW = 400, naturalH = 300, dpr = 1 } = {}) {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stageEl = root.querySelector(".viewer-stage");
    let rect = { ...stage };
    Object.defineProperty(stageEl, "getBoundingClientRect", {
      configurable: true,
      value: () => rect,
    });
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, get: () => dpr });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => naturalW });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => naturalH });
    viewer.setItem({ path: "/photos/p.jpg", name: "p.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    return { viewer, setStage: (next) => { rect = next; } };
  }

  const wrapSize = () => {
    const wrap = wrapOf(root);
    return [parseFloat(wrap.style.width), parseFloat(wrap.style.height)];
  };
  const percentNum = () => parseInt(root.querySelector(".viewer-zoom-percent").textContent, 10);

  it("stops a large image at the 8192px layer boundary, not at 1600%", () => {
    // 4000x3000 image, stage 800x600 → fit 0.2. Layer cap 8192/4000 = 2.048
    // binds below the 1600% cap → max rendered width exactly 8192px (205%).
    const { viewer } = setup({ naturalW: 4000, naturalH: 3000 });
    for (let i = 0; i < 30; i++) viewer.zoomIn();
    expect(viewer.getZoom()).toBeCloseTo(MAX_RENDERED_LAYER_PX / 4000 / 0.2, 5);
    expect(wrapSize()[0]).toBe(MAX_RENDERED_LAYER_PX);
    expect(wrapSize()[1]).toBe(6144); // 3000 * 2.048 — the short axis stays under the boundary
    expect(percentNum()).toBe(205); // Math.round(2.048 * 100)
  });

  it("lets a small image reach the 1600% hard cap", () => {
    // 400x300 image on a bigger stage → fit 1; layer cap 8192/400 = 20.48 is
    // above the percent cap, so 1600% is reachable.
    const { viewer } = setup({ naturalW: 400, naturalH: 300 });
    for (let i = 0; i < 30; i++) viewer.zoomIn();
    expect(viewer.getZoom()).toBe(MAX_ZOOM_PERCENT);
    expect(wrapSize()[0]).toBe(6400); // 400 * 16
    expect(percentNum()).toBe(1600);
  });

  it("halves the cap on a HiDPI display — the layer boundary is in device px", () => {
    const { viewer } = setup({ naturalW: 4000, naturalH: 3000, dpr: 2 });
    for (let i = 0; i < 30; i++) viewer.zoomIn();
    expect(wrapSize()[0]).toBe(MAX_RENDERED_LAYER_PX / 2); // 8192 device px at dpr 2
    expect(percentNum()).toBe(102); // scale 1.024
  });

  it("pulls an over-cap zoom back down when the stage grows (render re-clamps)", () => {
    // Fit 0.2 → max zoom 10.24 (layer 8192px). Zoom to the cap, then grow the
    // stage: fit rises, the cap in zoom-multiplier terms drops — the next
    // render must pull the zoom down instead of over-painting.
    const { viewer, setStage } = setup({ naturalW: 4000, naturalH: 3000 });
    for (let i = 0; i < 30; i++) viewer.zoomIn();
    expect(viewer.getZoom()).toBeCloseTo(10.24, 5);
    setStage({ width: 1600, height: 1200 }); // fit 0.4 → cap 2.048/0.4 = 5.12
    window.dispatchEvent(new Event("resize"));
    expect(viewer.getZoom()).toBeCloseTo(5.12, 5);
    expect(wrapSize()[0]).toBe(MAX_RENDERED_LAYER_PX); // the layer stays at the boundary
  });
});

describe("zoom with a large image — full-size source, always", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  async function setup() {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load")); // the full image loads — natural size is known
    return { viewer, img };
  }

  const percent = () => root.querySelector(".viewer-zoom-percent").textContent;

  it("keeps the full-size src and shrinks below fit when zooming out (no source swap)", async () => {
    const { viewer, img } = await setup();
    expect(percent()).toBe("50%"); // fit = 0.5 — the actual rendered scale
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg"); // always full-size

    viewer.zoomOut(); // fit → below fit (0.8)
    expect(percent()).toBe("40%"); // 0.5 * 0.8 — smaller than the window, honest percent
    // The image must shrink (explicit size) while KEEPING the full-size src —
    // a zoomed-out image never changes source.
    expect(wrapOf(root).style.width).toBe("640px"); // 1600 * 0.5 * 0.8 — smaller than fit
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
  });

  it("keeps the full-size src when zooming in and back to fit (no reloads)", async () => {
    const { viewer, img } = await setup();
    viewer.zoomIn(); // → 1.25 (zoomed in — src is the full image, same as fit now)
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg"); // still full — no swap
    viewer.zoomOut(); // → fit (1) — still full-size
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg"); // still full — no swap
    expect(percent()).toBe("50%"); // back at fit — the actual rendered scale
  });

  it("keeps full-size src and correct rendered size across load events when zooming in", async () => {
    const { viewer, img } = await setup(); // 800x600 stage, 1600x1200 original
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    expect(percent()).toBe("50%"); // fit: 0.5 * zoom 1, from the loaded image's size

    // Zoom in twice (fit → 1.25 → 1.5625): the src never changes (always full)
    // and each load event re-reads natural size from it (same values here).
    viewer.zoomIn(); // → full src (unchanged — same URL, no reload)
    img.dispatchEvent(new Event("load")); // browser loads the image again
    viewer.zoomIn();
    img.dispatchEvent(new Event("load"));
    expect(viewer.getZoom()).toBeCloseTo(1.5625);
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    // fit 0.5 * zoom 1.5625 = scale 0.78125 → width round(1600 * 0.78125) = 1250px
    expect(wrapOf(root).style.width).toBe("1250px");
    expect(percent()).toBe("78%"); // Math.round(0.78125 * 100)

    // Zoom out one step and let the image load again.
    viewer.zoomOut(); // → 1.25 — still zoomed in, stays full-size
    img.dispatchEvent(new Event("load"));
    expect(viewer.getZoom()).toBeCloseTo(1.25);
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    // fit 0.5 * zoom 1.25 = scale 0.625 → width round(1600 * 0.625) = 1000px
    expect(wrapOf(root).style.width).toBe("1000px");
    expect(percent()).toBe("63%"); // Math.round(0.625 * 100)
    viewer.destroy();
  });
});

describe("clampPan (edge constraint)", () => {
  it("clamps the pan so no image edge can appear inside the stage", () => {
    // Correct expectations computed from the rule (image larger than stage):
    expect(clampPan(50, 0, 800, 600, 1600, 1200).panX).toBe(50);
    expect(clampPan(50, 0, 800, 600, 1600, 1200).panY).toBe(0);
    expect(clampPan(999, 0, 800, 600, 1600, 1200).panX).toBe(400);
    expect(clampPan(-999, 0, 800, 600, 1600, 1200).panX).toBe(-400);
    expect(clampPan(0, 999, 800, 600, 1600, 1200).panY).toBe(300);
    expect(clampPan(0, -999, 800, 600, 1600, 1200).panY).toBe(-300);
    // Image larger in one axis only → that axis clamps, the other stays centered.
    expect(clampPan(30, -999, 800, 600, 1600, 300).panY).toBe(0);
    expect(clampPan(-30, 999, 800, 600, 1600, 300).panX).toBe(-30);
    // Image fits in an axis → that axis is forced to centered.
    expect(clampPan(-30, 0, 800, 600, 400, 300).panX).toBe(0);
    expect(clampPan(50, 20, 800, 600, 400, 300).panX).toBe(0);
    // Non-finite input falls back to 0 (centered, never NaN).
    expect(clampPan(NaN, undefined, 800, 600, 1600, 1200).panX).toBe(0);
    expect(clampPan(NaN, Infinity, 800, 600, 1600, 1200).panY).toBe(0);
  });
});

describe("anchoredPan (zoom keeps the content point under the anchor fixed)", () => {
  it("computes a pan that pins the content point at the anchor across the zoom", () => {
    // 800x600 stage, 1600x1200 image (fit = 0.5) — zoom 2 → 2.5, anchor at corner (100, 0).
    const p = anchoredPan({ stageW: 800, stageH: 600, naturalW: 1600, naturalH: 1200, fit: 0.5, zoomFrom: 2, zoomTo: 2.5, panX: 0, panY: 0, anchorX: 100, anchorY: 0 });
    // Current rendered size (s1 = 1.0): 1600x1200, centered → left -400, top -300.
    // Content point under the anchor: ((100+400)/1, (0+300)/1) = (500, 300) natural units.
    // New rendered size (s2 = 1.25): 2000x1500; new top-left must place (500,300) at the anchor:
    //   left2 = 100 - 500*1.25 = -525, top2 = 0 - 300*1.25 = -375 → pan = left - centered(-600) = 75, top - (-450) = 75
    expect(p.panX).toBeCloseTo(75, 5);
    expect(p.panY).toBeCloseTo(75, 5);
    // Sanity: the content point really lands back on the anchor after zoom.
    const s2 = 0.5 * 2.5;
    const centeredTop = (600 - 1500) / 2; // -450
    const left = Math.round(-600 + p.panX); // render rounds this way
    const top = Math.round(centeredTop + p.panY);
    expect(left + 500 * s2).toBeCloseTo(100, 5);
    expect(top + 300 * s2).toBeCloseTo(0, 5);
  });

  it("returns zero pan for degenerate input and handles non-overflowing images", () => {
    expect(anchoredPan({ stageW: 0, stageH: 600, naturalW: 1600, naturalH: 1200, fit: 0.5, zoomFrom: 1, zoomTo: 2, panX: 0, panY: 0, anchorX: 100, anchorY: 0 }).panX).toBe(0);
    // Image fits both axes (small) — the formula still yields a pan, and render/clamp
    // forces it back to centered (covered in the clamp tests above).
  });
});

describe("drag panning + zoom anchor (viewer wiring)", () => {
  let root;

  function setupZoomed({ stage = { width: 800, height: 600 }, naturalW = 1600, naturalH = 1200, zoomAnchor: anchorMode } = {}) {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}`, zoomAnchor: anchorMode });
    const stageEl = root.querySelector(".viewer-stage");
    Object.defineProperty(stageEl, "getBoundingClientRect", { configurable: true, value: () => ({ width: stage.width, height: stage.height, left: 0, top: 0 }) });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => naturalW });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => naturalH });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    viewer.zoomOriginal(); // rendered at natural size — overflows the stage (zoom = 1/fit)
    return { viewer, img };
  }

  const wrapOf = () => root.querySelector(".viewer-image-wrap");
  const stageOf = () => root.querySelector(".viewer-stage");

  it("toggles the grab cursor when the image overflows, and drag moves the image (clamped)", () => {
    const { viewer } = setupZoomed();
    expect(stageOf().classList.contains("can-pan")).toBe(true); // 1600x1200 in an 800x600 stage
    const wrap = wrapOf();

    // Left button down on the image, drag right by 200px.
    wrap.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 }));
    wrap.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 200, clientY: 100 }));
    expect(viewer.getPan().x).toBeCloseTo(200, 5);
    expect(wrap.style.transform).toContain("translate(-200px, -200px)"); // centered (-400/-300) + pan 200,100
    expect(stageOf().classList.contains("is-panning")).toBe(true);

    // Clamp: a larger drag cannot push the image past its edge.
    wrap.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 600, clientY: 100 }));
    expect(viewer.getPan().x).toBeCloseTo(400, 5); // max |panX| = (1600-800)/2
    expect(wrap.style.transform).toContain("translate(0px, -200px)"); // panX clamped to 400 → left = -400 + 400 = 0, top = -300 + 100

    wrap.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 600, clientY: 100 }));
    expect(stageOf().classList.contains("is-panning")).toBe(false);
    viewer.destroy();
  });

  it("a real drag suppresses the trailing double-click reset (and a clean click keeps it)", () => {
    const { viewer } = setupZoomed();
    expect(viewer.getZoom()).toBeCloseTo(2, 5); // zoomed in
    const wrap = wrapOf();
    const stage = stageOf();

    // Drag (real movement) — then a dblclick must not reset zoom.
    wrap.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 }));
    wrap.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 60, clientY: 0 }));
    wrap.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 60, clientY: 0 }));
    stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(viewer.getZoom()).toBeCloseTo(2, 5); // stayed zoomed — the drag was not a click

    // Clean click (no movement) → dblclick resets to fit.
    wrap.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 0, clientY: 0 }));
    wrap.dispatchEvent(new MouseEvent("pointerup", { bubbles: true, clientX: 0, clientY: 0 }));
    stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(viewer.getZoom()).toBe(1); // back to fit
    viewer.destroy();
  });

  it("zoom keeps the content point under the pointer fixed (mouse anchor), falling back to center when outside", () => {
    const { viewer } = setupZoomed(); // mouse mode by default, pointer never entered
    const stageEl = root.querySelector(".viewer-stage");
    const stageRect = { width: 800, height: 600 };

    // Pointer never entered → fallback to stage center (pan stays centered).
    viewer.zoomIn(); // zoom 2 → 2.5
    expect(viewer.getPan().x).toBeCloseTo(0, 5);
    expect(viewer.getPan().y).toBeCloseTo(0, 5);

    // Pointer inside the window — track it, then zoom: image grows around (100, 0).
    const wrap = wrapOf();
    root.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 0 }));
    const zoomBefore = viewer.getZoom(); // still 2.5 after the first zoom
    const panBefore = viewer.getPan(); // {x:0,y:0}
    root.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 0 }));
    viewer.zoomIn(); // zoom 2.5 → ~3.125
    const pan = viewer.getPan();
    expect(pan.x).toBeGreaterThanOrEqual(0); // image shifts toward the corner anchor
    expect(pan.y).toBeGreaterThanOrEqual(0);
    // Sanity: the content point under (100, 0) is preserved through the zoom.
    const s1 = 0.5 * (zoomBefore); // fit(0.5) * zoom
    const s2 = 0.5 * viewer.getZoom(); // fit(0.5) * new zoom
    const w1 = 1600 * s1, h1 = 1200 * s1;
    const left1 = (stageRect.width - w1) / 2 + panBefore.x;
    const top1 = (stageRect.height - h1) / 2 + panBefore.y;
    const contentX = (100 - left1) / s1, contentY = (0 - top1) / s1;
    const left2 = 100 - contentX * s2, top2 = 0 - contentY * s2;
    const panXExpected = left2 - (stageRect.width - 1600 * s2) / 2;
    const panYExpected = top2 - (stageRect.height - 1200 * s2) / 2;
    expect(pan.x).toBeCloseTo(Math.max(-400, Math.min(400, panXExpected)), 1); // clamped by the edge constraint
    expect(pan.y).toBeCloseTo(Math.max(-450, Math.min(450, panYExpected)), 1);
    expect(stageEl.classList.contains("can-pan")).toBe(true); // still overflowing at zoom ~3.1
    viewer.destroy();
  });

  it("honors zoomAnchor: 'center' — pointer position is ignored", () => {
    const { viewer } = setupZoomed({ zoomAnchor: "center" });
    root.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX: 100, clientY: 0 }));
    const panBefore = viewer.getPan(); // {0,0}
    viewer.zoomIn(); // zoom 2 → 2.5 — anchor = center, image stays centered
    expect(viewer.getPan().x).toBeCloseTo(panBefore.x, 5);
    expect(viewer.getPan().y).toBeCloseTo(panBefore.y, 5);
    viewer.destroy();
  });
});

describe("keyboard pan + slideshow gating (viewer wiring)", () => {
  it("panBy applies fixed steps and is clamped by the edge constraint (zero when fitting)", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", { configurable: true, value: () => ({ width: 800, height: 600 }) });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    viewer.zoomOriginal(); // overflows (1600x1200 at natural size)
    viewer.panBy(-48, 0); // small step, image moves left
    expect(viewer.getPan().x).toBeCloseTo(-48, 5);
    viewer.panBy(999, 0); // overshoot — clamped to max |panX| = (1600-800)/2
    expect(viewer.getPan().x).toBeCloseTo(400, 5);
    // Image fits in a dimension → pan is forced to centered there.
    viewer.zoomFit(); // back at fit — fits both axes, pan forced to 0
    expect(viewer.getPan()).toEqual({ x: 0, y: 0 });
    viewer.panBy(-48, 0); // inert: image fits — pan stays centered
    expect(viewer.getPan()).toEqual({ x: 0, y: 0 });
    viewer.destroy();
  });

  it("slideshow mode forces fit and pan, and zoom/pan are inert while active", () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", { configurable: true, value: () => ({ width: 800, height: 600 }) });
    const img = root.querySelector(".viewer-image");
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    img.dispatchEvent(new Event("load"));
    viewer.zoomOriginal(); // zoom = 2 — image overflows and can pan
    expect(viewer.getZoom()).toBeCloseTo(2, 5);
    expect(viewer.getPan()).toEqual({ x: 0, y: 0 });

    // Entering slideshow forces fit + centered pan.
    viewer.setSlideshow(true);
    expect(viewer.getZoom()).toBe(1); // forced fit
    expect(viewer.getPan()).toEqual({ x: 0, y: 0 });

    // Zoom and pan are inert while in slideshow mode.
    viewer.zoomIn(); // no-op — always fits in slideshow mode
    expect(viewer.getZoom()).toBe(1);
    viewer.panBy(-48, 0); // no-op
    expect(viewer.getPan()).toEqual({ x: 0, y: 0 });
    viewer.destroy();
  });
});
