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

  it("never hides when the delay is 0", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 0 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(60000);
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("setIdleMs re-arms the countdown with the new delay", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);

    overlay.setIdleMs(5000);
    vi.advanceTimersByTime(2000); // the old timer would have fired by now
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(3001); // the new countdown fires
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("setIdleMs to 0 keeps the chrome visible forever", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    overlay.setIdleMs(0);
    vi.advanceTimersByTime(60000);
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("holds the chrome visible while hovering an overlay element (no pointer movement)", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    // No pointer movement for long past the timeout — the chrome stays.
    vi.advanceTimersByTime(10000);
    expect(root.classList.contains("overlay-visible")).toBe(true);
  });

  it("starts the countdown fresh when leaving an overlay element", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    vi.advanceTimersByTime(600); // still hovering — no timer running
    bar.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    vi.advanceTimersByTime(600); // fresh countdown has not fired yet (starts at leave, not at enter)
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(401); // the fresh countdown fires at leave + 1000ms
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("never holds in slideshow mode (always hides after the set time)", () => {
    vi.useFakeTimers();
    root.classList.add("slideshow-mode");
    createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("does not hold when holdOnHover is disabled (timed hide even while hovering)", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000, holdOnHover: false });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("a pointermove to empty space resets the stale hover state (fresh countdown)", () => {
    vi.useFakeTimers();
    createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    // The pointer moves onto the empty stage — fresh truth from the event target.
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    vi.advanceTimersByTime(1001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("setHoldOnHover re-evaluates the current state live (disable arms a countdown)", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    vi.advanceTimersByTime(5000);
    expect(root.classList.contains("overlay-visible")).toBe(true); // holding — no timer armed
    overlay.setHoldOnHover(false); // now hides after the set time while hovering
    vi.advanceTimersByTime(1001); // re-armed countdown fires
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("stays hidden through trailing DOM events once the pointer left the window (hold-on-hover cannot re-show)", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true })); // hold on hover
    overlay.markLeft(); // pointer left the window — sticky hide, no DOM enter will follow
    expect(root.classList.contains("overlay-visible")).toBe(false);
    // Trailing DOM events on the chrome containers — ignored.
    bar.dispatchEvent(new MouseEvent("mouseleave", { bubbles: true }));
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true }));
    root.dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); // guarded by pointerLeft
    vi.advanceTimersByTime(5000); // long past the timeout — nothing re-armed, chrome stays hidden
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("re-shows and starts the countdown on re-entry after leaving the window", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    const bar = root.querySelector(".viewer-activity-bar");
    bar.dispatchEvent(new MouseEvent("mouseenter", { bubbles: true })); // hold on hover — visible
    overlay.markLeft(); // pointer left → hidden, sticky
    expect(root.classList.contains("overlay-visible")).toBe(false);
    overlay.markEntered(); // pointer re-entered (native) → show + fresh countdown
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(1001); // the countdown fires → hidden
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("setIdleMs with invalid values falls back to the default timeout", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 10000 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    overlay.setIdleMs("banana"); // invalid → default 2000ms
    vi.advanceTimersByTime(2001);
    expect(root.classList.contains("overlay-visible")).toBe(false);
  });

  it("setIdleMs while hidden stores the value without re-showing the chrome", () => {
    vi.useFakeTimers();
    const overlay = createOverlay(root, { idleMs: 1000 });
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    vi.advanceTimersByTime(1001); // hidden by the timer
    expect(root.classList.contains("overlay-visible")).toBe(false);
    overlay.setIdleMs(0); // hidden → must not re-show the chrome
    expect(root.classList.contains("overlay-visible")).toBe(false);
    root.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(root.classList.contains("overlay-visible")).toBe(true);
    vi.advanceTimersByTime(60000); // new delay is "never hide"
    expect(root.classList.contains("overlay-visible")).toBe(true);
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
