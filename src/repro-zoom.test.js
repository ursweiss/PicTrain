import { describe, it, expect } from "vitest";
import { createViewer } from "./viewer.js";

function stubRect(stage, w, h) {
  Object.defineProperty(stage, "getBoundingClientRect", {
    configurable: true,
    value: () => ({ width: w, height: h }),
  });
}

describe("repro", () => {
  it("traces zoomIn/zoomOut from a zoomed state", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app");
    const viewer = createViewer(root, {
      toUrl: (p) => `test://${p}`,
      resolveImageUrl: async () => "preview:///cache/big.jpg",
    });
    const stage = root.querySelector(".viewer-stage");
    stubRect(stage, 800, 600);
    const img = root.querySelector(".viewer-image");
    viewer.setItem({ path: "/photos/big.jpg", name: "big.jpg" }, { index: 0, total: 1 });

    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });

    const trace = [];
    const snap = (label) => trace.push(`${label}: zoom=${viewer.getZoom()} src=${img.getAttribute("src")} w=${JSON.stringify(img.style.width)} maxW=${JSON.stringify(img.style.maxWidth)}`);

    await new Promise((r) => setTimeout(r, 30));
    img.dispatchEvent(new Event("load"));

    // Zoom in twice → 1.5625
    viewer.zoomIn();
    img.dispatchEvent(new Event("load"));
    viewer.zoomIn();
    img.dispatchEvent(new Event("load"));
    snap("zoomed-to-1.5625");

    // Press minus
    viewer.zoomOut();
    snap("after-zoomOut");
    img.dispatchEvent(new Event("load"));
    snap("after-full-load");

    // Press plus
    viewer.zoomIn();
    snap("after-zoomIn");
    img.dispatchEvent(new Event("load"));
    snap("after-full-load2");

    expect(trace).toEqual([]);
  });
});
