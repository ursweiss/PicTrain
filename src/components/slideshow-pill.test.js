import { describe, it, expect, beforeEach, vi } from "vitest";
import { createSlideshowPill } from "./slideshow-pill.js";

describe("createSlideshowPill", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div class="viewer"></div>';
    root = document.querySelector(".viewer");
  });

  it("throws when the root is missing", () => {
    expect(() => createSlideshowPill(null)).toThrow(/Missing viewer root/);
  });

  it("builds the pill with play/pause, order, repeat and exit buttons", () => {
    createSlideshowPill(root);
    const pill = root.querySelector(".viewer-slideshow-pill");
    expect(pill).toBeTruthy();
    expect(pill.getAttribute("role")).toBe("toolbar");
    expect(pill.querySelector(".viewer-slideshow-pill-play")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-order")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-repeat")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-exit")).toBeTruthy();
  });

  it("wires the play/pause button", () => {
    const onTogglePlay = vi.fn();
    createSlideshowPill(root, { onTogglePlay });
    root.querySelector(".viewer-slideshow-pill-play").click();
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it("wires the order toggle", () => {
    const onToggleOrder = vi.fn();
    createSlideshowPill(root, { onToggleOrder });
    root.querySelector(".viewer-slideshow-pill-order").click();
    expect(onToggleOrder).toHaveBeenCalledTimes(1);
  });

  it("wires the repeat toggle", () => {
    const onToggleRepeat = vi.fn();
    createSlideshowPill(root, { onToggleRepeat });
    root.querySelector(".viewer-slideshow-pill-repeat").click();
    expect(onToggleRepeat).toHaveBeenCalledTimes(1);
  });

  it("wires the exit button", () => {
    const onExit = vi.fn();
    createSlideshowPill(root, { onExit });
    root.querySelector(".viewer-slideshow-pill-exit").click();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("reflects the playing state on the play button", () => {
    const pill = createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-play");

    pill.setState({ playing: true, order: "sequential", repeat: "once" });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("active")).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("Pause slideshow");

    pill.setState({ playing: false, order: "sequential", repeat: "once" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("active")).toBe(false);
    expect(btn.getAttribute("aria-label")).toBe("Play slideshow");
  });

  it("reflects the order and repeat labels", () => {
    const pill = createSlideshowPill(root);
    const orderBtn = root.querySelector(".viewer-slideshow-pill-order");
    const repeatBtn = root.querySelector(".viewer-slideshow-pill-repeat");

    pill.setState({ playing: false, order: "random", repeat: "endless" });
    expect(orderBtn.textContent).toBe("Random");
    expect(repeatBtn.textContent).toBe("Endless");
    expect(orderBtn.getAttribute("aria-label")).toContain("Random");
    expect(repeatBtn.getAttribute("aria-label")).toContain("Endless");

    pill.setState({ playing: false, order: "sequential", repeat: "once" });
    expect(orderBtn.textContent).toBe("Sequential");
    expect(repeatBtn.textContent).toBe("Once");
  });

  it("removes the pill on destroy", () => {
    const pill = createSlideshowPill(root);
    pill.destroy();
    expect(root.querySelector(".viewer-slideshow-pill")).toBeNull();
  });
});
