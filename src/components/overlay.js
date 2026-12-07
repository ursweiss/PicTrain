// Hover overlay: the activity bar (previous / play-pause / next) and the
// idle-driven show/hide behavior for the viewer chrome (activity bar, arrows,
// thumbnail strip, bottom bar).
//
// All chrome is hidden by default. It shows when the mouse moves over the
// viewer (or when explicitly shown) and hides after `idleMs` milliseconds
// without mouse movement — default 2000 — when the pointer is still within
// the window. If the pointer leaves the window entirely, the chrome hides
// immediately: on Linux the backend emits a "pointer-left-window" event via a
// native GTK leave-notify signal (wired in main.js); elsewhere the window
// blur fallback below hides it. The thumbnail strip can be pinned (always
// visible) via `toggleThumbnails()` — the "Toggle thumbnails" shortcut uses
// this.
//
// The idle timeout is hardcoded for now; it will become configurable later.

import { icon } from "../icons.js";

export const DEFAULT_IDLE_MS = 2000;

/**
 * Builds the activity bar inside `viewerRoot` and wires the chrome visibility.
 *
 * Options:
 * - `onPrev` / `onNext`: called when the activity bar arrows are clicked.
 * - `onTogglePlay`: called when the play/pause button is clicked.
 * - `idleMs`: inactivity timeout in ms before the chrome hides (default 2000).
 *   The chrome hides instantly when the pointer leaves the window.
 *
 * Returns an API: `setSlideshow(on)`, `toggleThumbnails()`,
 * `isThumbnailsPinned()`, `show()`, `hide()`, `resetIdle()`, `destroy()`.
 */
export function createOverlay(viewerRoot, { onPrev, onNext, onTogglePlay, idleMs = DEFAULT_IDLE_MS } = {}) {
  if (!viewerRoot) throw new Error("Missing viewer root element");
  const idle = Number(idleMs) > 0 ? Number(idleMs) : DEFAULT_IDLE_MS;
  let idleTimer = null;
  // Set once the pointer leaves the window (via the native
  // "pointer-left-window" event or the window-blur fallback). While set,
  // pointermove events are ignored so a trailing pointermove right after the
  // leave event cannot re-show the chrome and cause a flicker. Cleared by the
  // native "pointer-entered-window" event or the viewer's pointerenter.
  let pointerLeft = false;

  // --- Activity bar markup ------------------------------------------------
  const bar = document.createElement("div");
  bar.className = "viewer-activity-bar";
  bar.setAttribute("role", "toolbar");
  bar.setAttribute("aria-label", "Viewer activity bar");
  bar.innerHTML = `
    <button class="viewer-activity-btn viewer-activity-prev" type="button" aria-label="Previous image" title="Previous">${icon("prev")}</button>
    <button class="viewer-activity-btn viewer-activity-play" type="button" aria-label="Toggle slideshow" title="Toggle slideshow" aria-pressed="false">${icon("play")}</button>
    <button class="viewer-activity-btn viewer-activity-next" type="button" aria-label="Next image" title="Next">${icon("next")}</button>
  `;
  viewerRoot.appendChild(bar);

  const prevBtn = bar.querySelector(".viewer-activity-prev");
  const nextBtn = bar.querySelector(".viewer-activity-next");
  const playBtn = bar.querySelector(".viewer-activity-play");

  prevBtn.addEventListener("click", () => {
    if (onPrev) onPrev();
  });
  nextBtn.addEventListener("click", () => {
    if (onNext) onNext();
  });
  playBtn.addEventListener("click", () => {
    if (onTogglePlay) onTogglePlay();
  });

  // --- Chrome visibility --------------------------------------------------
  function show() {
    viewerRoot.classList.add("overlay-visible");
  }

  function hide() {
    viewerRoot.classList.remove("overlay-visible");
  }

  function clearIdle() {
    if (idleTimer !== null) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function resetIdle() {
    show();
    clearIdle();
    idleTimer = setTimeout(() => {
      idleTimer = null;
      hide();
    }, idle);
  }

  function hideNow() {
    clearIdle();
    hide();
  }

  // Hides the chrome instantly and marks the pointer as left the window —
  // pointermove events are ignored until the pointer re-enters the window.
  function markLeft() {
    pointerLeft = true;
    hideNow();
  }

  // Clears the pointer-left flag and shows the chrome (pointer re-entered).
  function markEntered() {
    pointerLeft = false;
    resetIdle();
  }

  // Pointer events are the canonical modern events; mouse events are kept as
  // a fallback for older engines. Synthetic pointer events (e.g. from the
  // embedded WebDriver) only produce pointer* events, so both are wired.
  //
  // Note: no leave/out handlers — the pointer leaving the viewer (e.g. to the
  // title bar, which is still within the window) must NOT hide the chrome
  // instantly; the 2s idle delay applies to any pointer within the window.
  // The pointer leaving the window entirely is handled by the native
  // "pointer-left-window" event (wired in main.js) plus the window blur
  // fallback below.
  const onMove = () => {
    if (pointerLeft) return;
    resetIdle();
  };
  const onEnter = () => {
    if (pointerLeft) pointerLeft = false;
    resetIdle();
  };

  const moveEvents = ["pointermove", "mousemove"];
  const enterEvents = ["pointerenter", "mouseenter"];
  for (const ev of moveEvents) viewerRoot.addEventListener(ev, onMove, { passive: true });
  for (const ev of enterEvents) viewerRoot.addEventListener(ev, onEnter);

  // The window losing focus means the pointer is no longer within the window
  // (another window or app took focus) — hide the chrome instantly and ignore
  // trailing pointermove events until the pointer re-enters.
  const onWindowBlur = () => markLeft();
  window.addEventListener("blur", onWindowBlur);

  return {
    /** Reflects the slideshow state on the play/pause button. */
    setSlideshow(on) {
      const active = Boolean(on);
      playBtn.setAttribute("aria-pressed", String(active));
      playBtn.classList.toggle("active", active);
      playBtn.innerHTML = active ? icon("pause") : icon("play");
    },
    /**
     * Toggles the pinned state of the thumbnail banner. Returns the new pin
     * state (true = pinned/always visible).
     */
    toggleThumbnails() {
      return viewerRoot.classList.toggle("thumbnails-pinned");
    },
    isThumbnailsPinned() {
      return viewerRoot.classList.contains("thumbnails-pinned");
    },
    /** Shows the chrome and restarts the idle countdown. */
    show: resetIdle,
    /** Hides the chrome immediately (cancels the idle countdown). */
    hide: hideNow,
    /** Hides the chrome instantly and ignores pointer movement until the pointer re-enters the window. */
    markLeft,
    /** Clears the pointer-left flag and shows the chrome (pointer re-entered). */
    markEntered,
    /** Shows the chrome and restarts the idle countdown. */
    resetIdle,
    destroy() {
      clearIdle();
      for (const ev of ["pointermove", "mousemove"]) viewerRoot.removeEventListener(ev, onMove);
      for (const ev of ["pointerenter", "mouseenter"]) viewerRoot.removeEventListener(ev, onEnter);
      window.removeEventListener("blur", onWindowBlur);
      hide();
      bar.remove();
    },
  };
}
