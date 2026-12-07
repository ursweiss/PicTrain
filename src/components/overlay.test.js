import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createOverlay, DEFAULT_IDLE_MS } from "./overlay.js";

describe("createOverlay", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div class="viewer"></div>';
    root = document.querySelector(".viewer");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("throws when the root is missing", () => {
    expect(() => createOverlay(null)).toThrow(/Missing viewer root/);
  });

  it("builds the activity bar with prev / play-pause / next", () => {
    createOverlay(root);
    const bar = root.querySelector(".viewer-activity-bar");
    expect(bar).toBeTruthy();
    expect(bar.querySelector(".viewer-activity-prev")).toBeTruthy();
    expect(bar.querySelector(".viewer-activity-play")).toBeTruthy();
    expect(bar.querySelector(".viewer-activity-next")).toBeTruthy();
  });

  it("starts hidden", () => {
    createOverlay(root);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("shows the chrome on mouseenter", () => {
    createOverlay(root);
    root.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("shows the chrome on pointerenter", () => {
    createOverlay(root);
    root.dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("shows the chrome on pointermove and hides it after the idle timeout", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("shows the chrome on mousemove and hides it after the idle timeout", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("resets the idle countdown on every mousemove", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(600);
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    vi.advanceTimersByTime(600);
    // Still visible: the countdown restarted on the second move.
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(401);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("uses the default idle timeout of 2000ms", () => {
    expect(DEFAULT_IDLE_MS).toBe(2000);
  });

  it("explicit show() shows and starts the idle countdown", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    overlay.show();
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("explicit hide() hides immediately and cancels the countdown", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    overlay.show();
    overlay.hide();
    expect(root.classList.contains("overlay-visible")).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("keeps the chrome visible on mouseleave until the idle timer fires", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 10000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    root.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    // The pointer leaving the viewer (e.g. to the title bar, which is still
    // within the window) does not hide the chrome instantly — the idle
    // delay applies.
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(10001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("hides instantly when the window loses focus", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 10000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("markLeft hides the chrome and ignores pointer movement until the pointer re-enters", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 10000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);

    // The pointer left the window — the chrome hides instantly…
    overlay.markLeft();
    expect(root.classList.contains("overlay-visible")).toBe(false);

    // …and a trailing pointermove (e.g. right after the leave event) does
    // NOT re-show the chrome.
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(root.classList.contains("overlay-visible")).toBe(false);

    // The pointer re-entered the window — the chrome shows again.
    root.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("markEntered clears the sticky hide and shows the chrome", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 10000 });
    overlay.markLeft();
    expect(root.classList.contains("overlay-visible")).toBe(false);

    overlay.markEntered();
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("markLeft is also triggered by window blur", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 10000 });
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    window.dispatchEvent(new Event("blur"));
    expect(root.classList.contains("overlay-visible")).toBe(false);
    // Trailing pointer movement stays hidden (sticky flag from blur).
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("wires the arrow buttons", () => {
    let prevCalls = 0;
    let nextCalls = 0;
    createOverlay(root, {
      onPrev: () => { prevCalls += 1; },
      onNext: () => { nextCalls += 1; },
    });
    root.querySelector(".viewer-activity-prev").click();
    root.querySelector(".viewer-activity-next").click();
    expect(prevCalls).toBe(1);
    expect(nextCalls).toBe(1);
  });

  it("wires the play/pause button", () => {
    let calls = 0;
    createOverlay(root, { onTogglePlay: () => { calls += 1; } });
    root.querySelector(".viewer-activity-play").click();
    expect(calls).toBe(1);
  });

  it("reflects the slideshow state on the play button", () => {
    const overlay = createOverlay(root);
    const btn = root.querySelector(".viewer-activity-play");
    overlay.setSlideshow(true);
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("active")).toBe(true);
    expect(btn.innerHTML).toContain('data-icon="pause"');
    overlay.setSlideshow(false);
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("active")).toBe(false);
    expect(btn.innerHTML).toContain('data-icon="play"');
  });

  it("renders the activity bar buttons as SVG icons", () => {
    createOverlay(root);
    expect(root.querySelector(".viewer-activity-prev").innerHTML).toContain('data-icon="prev"');
    expect(root.querySelector(".viewer-activity-play").innerHTML).toContain('data-icon="play"');
    expect(root.querySelector(".viewer-activity-next").innerHTML).toContain('data-icon="next"');
  });

  it("toggles thumbnail pinning", () => {
    const overlay = createOverlay(root);
    expect(overlay.toggleThumbnails()).toBe(true);
    expect(overlay.isThumbnailsPinned()).toBe(true);
    expect(overlay.toggleThumbnails()).toBe(false);
    expect(overlay.isThumbnailsPinned()).toBe(false);
  });

  it("removes the bar and listeners on destroy", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    overlay.show();
    overlay.destroy();
    expect(root.querySelector(".viewer-activity-bar")).toBeNull();
    // The pending idle timer is cancelled — no re-show after destroy.
    vi.advanceTimersByTime(5000);
    expect(root.classList.contains("overlay-visible")).toBe(false);
    // Listeners are gone: pointer movement must not re-show the chrome.
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });
});
