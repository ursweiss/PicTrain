import { describe, it, expect, beforeEach } from "vitest";
import {
  MIN_ZOOM,
  MAX_ZOOM,
  fitScale,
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
    expect(root.querySelector(".viewer-btn.viewer-fit")).toBeTruthy();
    expect(root.querySelector(".viewer-btn.viewer-slideshow")).toBeTruthy();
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

  it("setSlideshow reflects the state on the button and the chip", () => {
    const viewer = createViewer(root, { toUrl: (p) => `test://${p}` });
    viewer.setSlideshow(true);
    const btn = root.querySelector(".viewer-slideshow");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("active")).toBe(true);
    expect(root.querySelector(".viewer-slideshow-chip").hidden).toBe(false);

    viewer.setSlideshow(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("active")).toBe(false);
    expect(root.querySelector(".viewer-slideshow-chip").hidden).toBe(true);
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
    root.querySelector(".viewer-fit").click();
    expect(viewer.getZoom()).toBe(1);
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

  it("throws when the root element is missing", () => {
    expect(() => createViewer(null)).toThrow(/Missing viewer root/);
  });
});
