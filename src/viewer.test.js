import { describe, it, expect, beforeEach, vi } from "vitest";

/** jsdom has no layout — stub the rendered width for slide-distance math. */
function stubWidth(el, value) {
  Object.defineProperty(el, "clientWidth", { configurable: true, get: () => value });
}
import {
  MIN_ZOOM,
  MAX_ZOOM,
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

describe("clampZoom / zoomIn / zoomOut", () => {
  it("clamps into the supported range", () => {
    expect(clampZoom(1)).toBe(1);
    expect(clampZoom(0.01)).toBe(MIN_ZOOM);
    expect(clampZoom(50)).toBe(MAX_ZOOM);
    expect(clampZoom(NaN)).toBe(1);
  });

  it("zoomIn and zoomOut step by 1.25x", () => {
    expect(zoomIn(1)).toBeCloseTo(1.25);
    expect(zoomOut(1)).toBeCloseTo(0.8);
  });

  it("zoomIn/zoomOut respect the clamp", () => {
    expect(zoomIn(MAX_ZOOM)).toBe(MAX_ZOOM);
    expect(zoomOut(MIN_ZOOM)).toBe(MIN_ZOOM);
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
    expect(exit.nextElementSibling).toBe(img);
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
    expect(img.style.width).toBe("1600px"); // rendered at its natural size
    expect(percentBtn.textContent).toBe("100%"); // and the button reads 1:1 rendered scale

    percentBtn.click(); // at original → fit
    expect(viewer.getZoom()).toBe(1);
    expect(img.style.width).toBe(""); // back to CSS contain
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
    expect(img.style.width).toBe("1600px");
    expect(img.style.height).toBe("1200px");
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
    expect(img.style.width).toBe("1600px"); // rendered at its natural size

    viewer.toggleZoomLevel(); // at original → fit
    expect(viewer.getZoom()).toBe(1);
    expect(img.style.width).toBe(""); // back to CSS contain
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

describe("createViewer with resolveImageUrl (lazy preview)", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  function tick(ms = 10) {
    return new Promise((r) => setTimeout(r, ms));
  }

  it("uses the preview URL in fit mode once resolved", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 1600, height: 1200 }),
    });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    // The src is not set synchronously — the preview is resolved first.
    await tick();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("preview:///cache/big.jpg");
    viewer.destroy();
  });

  it("falls back to the full-size image when the preview is unavailable", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => null,
    });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    await tick();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("test:///photos/a.jpg");
    viewer.destroy();
  });

  it("falls back to the full-size image when resolution fails", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => { throw new Error("boom"); },
    });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 0, total: 1 });
    await tick();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("test:///photos/a.jpg");
    viewer.destroy();
  });

  it("switches to the full-size image when zoomed in", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 1600, height: 1200 }),
    });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    await tick();
    const img = root.querySelector(".viewer-image");
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg");

    viewer.zoomIn();
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    viewer.destroy();
  });

  it("returns to the preview when zooming back to fit", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 1600, height: 1200 }),
    });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    await tick();

    viewer.zoomIn();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("test:///photos/big.jpg");

    viewer.zoomFit();
    expect(root.querySelector(".viewer-image").getAttribute("src")).toBe("preview:///cache/big.jpg");
    viewer.destroy();
  });

  it("ignores a stale preview resolution after the item changes", async () => {
    let resolveFirst;
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: (item) => {
        if (item.name === "first.jpg") {
          return new Promise((r) => { resolveFirst = () => r({ url: "preview:///first.jpg", width: 1600, height: 1200 }); });
        }
        return Promise.resolve({ url: "preview:///second.jpg", width: 1600, height: 1200 });
      },
    });
    viewer.setItem({ path: "/photos/first.jpg", name: "first.jpg" }, { index: 0, total: 2 });
    viewer.setItem({ path: "/photos/second.jpg", name: "second.jpg" }, { index: 1, total: 2 });
    await tick();
    const img = root.querySelector(".viewer-image");
    expect(img.getAttribute("src")).toBe("preview:///second.jpg");

    // The stale first-item resolution must not clobber the current image.
    resolveFirst();
    await tick();
    expect(img.getAttribute("src")).toBe("preview:///second.jpg");
    viewer.destroy();
  });

  it("keeps the counter and name even while the preview is pending", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: () => new Promise(() => {}), // never resolves
    });
    viewer.setItem({ path: "/photos/a.jpg", name: "a.jpg" }, { index: 2, total: 5 });
    expect(root.querySelector(".viewer-counter").textContent).toBe("3 / 5");
    expect(root.querySelector(".viewer-name").textContent).toBe("a.jpg");
    viewer.destroy();
  });

  it("zoomOriginal renders at the ORIGINAL size, not the preview's", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 6000, height: 4000 }),
    });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    await tick();

    // The preview is loaded (src = preview URL); natural stays the ORIGINAL
    // size from the resolution, not the preview's.
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg");

    // Fit: 800x600 stage, 6000x4000 image → fit = 0.1333. 100% → zoom = 7.5.
    viewer.zoomOriginal();
    expect(viewer.getZoom()).toBeCloseTo(7.5, 1);
    // The image is rendered at its natural size (6000x4000).
    expect(img.style.width).toBe("6000px");
    expect(img.style.height).toBe("4000px");
    viewer.destroy();
  });

  it("shows the zoom percent from the original size", async () => {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 6000, height: 4000 }),
    });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    await tick();

    // Fit: fit = 0.1333 → 13% (the actual rendered scale, not the preview's).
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
    expect(img.style.width).toBe(""); // CSS contain renders at natural size
    expect(img.style.maxWidth).toBe("");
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
    expect(img.style.width).toBe("500px"); // 400 * 1.25 — actually rendered bigger than natural
    expect(viewer.getZoom()).toBeCloseTo(1.25);
  });

  it("zoomOut steps below natural size from the fit state (100% → 80%)", () => {
    const { viewer, img } = setup(400, 300);
    viewer.zoomOut();
    expect(percent()).toBe("80%"); // 1 * 0.8 — not the raw (unclamped) fit
    expect(img.style.width).toBe("320px"); // 400 * 0.8 — smaller than natural, inside the stage
    expect(viewer.getZoom()).toBeCloseTo(0.8);
  });

  it("zoomFit after zooming back to the CSS path (natural size, percent 100%)", () => {
    const { viewer, img } = setup(400, 300);
    viewer.zoomIn();
    expect(percent()).toBe("125%");
    viewer.zoomFit();
    expect(percent()).toBe("100%");
    expect(img.style.width).toBe(""); // back to CSS contain — natural size, never upscaled
  });
});

describe("zoom with a large image (preview) — below-fit keeps the preview", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    root = document.getElementById("app");
  });

  function tick(ms = 10) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function setup() {
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => ({ url: "preview:///cache/big.jpg", width: 1600, height: 1200 }),
    });
    const stage = root.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    const img = root.querySelector(".viewer-image");
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });
    await tick();
    return { viewer, img };
  }

  const percent = () => root.querySelector(".viewer-zoom-percent").textContent;

  it("keeps the preview and shrinks below fit when zooming out (no full-image reload)", async () => {
    const { viewer, img } = await setup();
    expect(percent()).toBe("50%"); // fit = 0.5 — the actual rendered scale
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg");

    viewer.zoomOut(); // fit → below fit (0.8)
    expect(percent()).toBe("40%"); // 0.5 * 0.8 — smaller than the window, honest percent
    // The image must shrink (explicit size) while KEEPING the downscaled preview —
    // a zoomed-out image never needs the full-size source.
    expect(img.style.width).toBe("640px"); // 1600 * 0.5 * 0.8 — smaller than fit
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg");
  });

  it("returns to the preview when zooming back to fit", async () => {
    const { viewer, img } = await setup();
    viewer.zoomIn();
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg"); // zoomed in → full image
    viewer.zoomOut();
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg"); // back at fit → preview
    viewer.zoomOut();
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg"); // below fit → preview too
    expect(percent()).toBe("40%");
  });

  it("keeps full-size src and correct rendered size across load events when zooming in", async () => {
    const { viewer, img } = await setup(); // preview path: 800x600 stage, 1600x1200 original
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });

    // A preview load event must NOT clobber the original size from resolution.
    img.dispatchEvent(new Event("load"));
    expect(img.getAttribute("src")).toBe("preview:///cache/big.jpg");
    expect(percent()).toBe("50%"); // still fit: 0.5 * zoom 1, from the ORIGINAL size

    // Zoom in twice (fit → 1.25 → 1.5625): src swaps to the full image and
    // each load event re-reads natural size from it (same values here).
    viewer.zoomIn(); // → full src
    img.dispatchEvent(new Event("load")); // browser loads the full image
    viewer.zoomIn();
    img.dispatchEvent(new Event("load"));
    expect(viewer.getZoom()).toBeCloseTo(1.5625);
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    // fit 0.5 * zoom 1.5625 = scale 0.78125 → width round(1600 * 0.78125) = 1250px
    expect(img.style.width).toBe("1250px");
    expect(percent()).toBe("78%"); // Math.round(0.78125 * 100)

    // Zoom out one step and let the full image load again.
    viewer.zoomOut(); // → 1.25 — still zoomed in, stays full-size
    img.dispatchEvent(new Event("load"));
    expect(viewer.getZoom()).toBeCloseTo(1.25);
    expect(img.getAttribute("src")).toBe("test:///photos/big.jpg");
    // fit 0.5 * zoom 1.25 = scale 0.625 → width round(1600 * 0.625) = 1000px
    expect(img.style.width).toBe("1000px");
    expect(percent()).toBe("63%"); // Math.round(0.625 * 100)
    viewer.destroy();
  });
});
