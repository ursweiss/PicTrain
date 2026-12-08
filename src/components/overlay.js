// Hover overlay: the activity bar (previous / play-pause / next) and the
// idle-driven show/hide behavior for the viewer chrome (activity bar, arrows,
// thumbnail strip, bottom bar).
//
// All chrome is hidden by default. It shows when the mouse moves over the
// viewer (or when explicitly shown) and hides after `idleMs` milliseconds
// without mouse movement — default 2000, configurable via the settings file
// (`hideOverlayAfterSeconds`) — when the pointer is still within the window.
// An idle of `0` means "never hide": the chrome stays visible after every
// pointer move. Hold-on-hover (configurable): when the pointer hovers any of
// the overlay elements, the hide timer does not run — the chrome stays visible.
// When outside them, the hide timer runs as usual (leaving an element restarts
// it). This never applies in slideshow mode — there the pill always hides after
// the set time. If the pointer leaves the window entirely, the chrome hides
// immediately: on Linux the backend emits a "pointer-left-window" event via
// a native GTK leave-notify signal (wired in main.js); elsewhere the window
// blur fallback below hides it. The thumbnail strip can be pinned (always
// visible) via `toggleThumbnails()` — the "Toggle thumbnails" shortcut uses
// this.

import { icon } from "../icons.js";

export const DEFAULT_IDLE_MS = 2000;

/**
 * Builds the activity bar inside `viewerRoot` and wires the chrome visibility.
 *
 * Options:
 * - `onPrev` / `onNext`: called when the activity bar arrows are clicked.
 * - `onTogglePlay`: called when the play/pause button is clicked.
 * - `idleMs`: inactivity timeout in ms before the chrome hides (default 2000).
 *   `0` means "never hide" — the chrome stays visible after every pointer
 *   move. The chrome hides instantly when the pointer leaves the window,
 *   regardless of this setting.
 * - `holdOnHover`: when on (default true), the chrome stays visible while the
 *   pointer hovers any of the overlay elements (topbar, arrows, bottom bar
 *   incl. thumbnail strip and controls, activity bar) — the hide timer only
 *   runs when the pointer is outside them. Never applies in slideshow mode:
 *   there the chrome (and the pill) always hides after `idleMs`.
 *
 * Returns an API: `setSlideshow(on)`, `toggleThumbnails()`,
 * `isThumbnailsPinned()`, `show()`, `hide()`, `setIdleMs(ms)`,
 * `setHoldOnHover(on)`, `resetIdle()`, `markLeft()`, `markEntered()`,
 * `destroy()`.
 */
export function createOverlay(viewerRoot, { onPrev, onNext, onTogglePlay, idleMs = DEFAULT_IDLE_MS, holdOnHover: holdDefault = true } = {}) {
  if (!viewerRoot) throw new Error("Missing viewer root element");
  const idleRaw = Number(idleMs);
  // `0` is meaningful (never hide) — only negative/invalid values fall back
  // to the default timeout.
  let idle = Number.isFinite(idleRaw) && idleRaw >= 0 ? Math.floor(idleRaw) : DEFAULT_IDLE_MS;
  let idleTimer = null;
  // Set once the pointer leaves the window (via the native
  // "pointer-left-window" event or the window-blur fallback). While set,
  // pointermove events are ignored so a trailing pointermove right after the
  // leave event cannot re-show the chrome and cause a flicker. Cleared by the
  // native "pointer-entered-window" event or the viewer's pointerenter.
  let pointerLeft = false;
  // Hold-on-hover (see the option doc): tracks whether the pointer is over an
  // overlay element. Maintained by mouseenter/mouseleave listeners on the
  // chrome containers plus a fresh re-read from each pointermove event target,
  // so the state cannot go stale after a window blur or mode switch.
  let holdOnHover = Boolean(holdDefault);
  let hovering = false;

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

  // The overlay elements whose hover state keeps the chrome visible (see
  // hold-on-hover above). The activity bar is created by this module; the
  // others are built by the viewer. They are flat siblings — no nesting — so a
  // single boolean is sufficient.
  const CHROME_SELECTOR = ".viewer-topbar, .viewer-arrow, .viewer-chrome-bottom, .viewer-activity-bar";
  const chromeEls = [...viewerRoot.querySelectorAll(CHROME_SELECTOR)];

  function isChromeTarget(target) {
    return target instanceof Element && Boolean(target.closest?.(CHROME_SELECTOR));
  }

  function isSlideshowMode() {
    return viewerRoot.classList.contains("slideshow-mode");
  }

  // Hold-on-hover is active only in browsing mode, with the pointer over a
  // chrome element — slideshow view always hides after the set time.
  function holdActive() {
    return holdOnHover && !isSlideshowMode() && hovering;
  }

  function onChromeEnter() {
    if (pointerLeft) return; // sticky hide — DOM events must not re-show the chrome
    hovering = true;
    resetIdle();
  }

  function onChromeLeave() {
    if (pointerLeft) return; // same sticky-hide rule — the pointer left the window
    hovering = false;
    resetIdle(); // fresh countdown from the moment of leaving
  }

  for (const el of chromeEls) {
    for (const ev of ["pointerenter", "mouseenter"]) el.addEventListener(ev, onChromeEnter);
    for (const ev of ["pointerleave", "mouseleave"]) el.addEventListener(ev, onChromeLeave);
  }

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
    if (pointerLeft) return; // sticky hide — no DOM event may re-show the chrome
    show();
    clearIdle();
    if (idle <= 0) return; // never hide — the pointer-leave behavior is unchanged
    if (holdActive()) return; // hovering an overlay element — no hide timer runs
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
    hovering = false;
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
  const onMove = (event) => {
    if (pointerLeft) return; // trailing move right after the leave event — ignore
    hovering = isChromeTarget(event.target); // fresh truth from the actual event target
    resetIdle();
  };
  const onEnter = (event) => {
    if (pointerLeft) pointerLeft = false;
    hovering = isChromeTarget(event.target); // same freshness rule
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
    /**
     * Updates the idle timeout (ms). When the chrome is visible, re-arms the
     * countdown with the new delay; when hidden, just stores the value so
     * the next pointer move applies it. Invalid values fall back to the
     * default timeout (0 stays "never hide").
     */
    setIdleMs(ms) {
      const next = Number(ms);
      idle = Number.isFinite(next) && next >= 0 ? Math.floor(next) : DEFAULT_IDLE_MS;
      if (viewerRoot.classList.contains("overlay-visible")) {
        resetIdle(); // re-arm with the new delay
      } else {
        clearIdle(); // drop any stale pending timer — the next move re-arms it
      }
    },
    /**
     * Updates the hold-on-hover rule (boolean). When the chrome is visible,
     * re-evaluates immediately — an enabled hold keeps the chrome up while
     * hovering, a disabled one arms the normal countdown. When hidden, just
     * stores the value so the next pointer move applies it.
     */
    setHoldOnHover(on) {
      holdOnHover = Boolean(on);
      if (viewerRoot.classList.contains("overlay-visible")) {
        resetIdle(); // re-evaluate with the new rule
      } else {
        clearIdle(); // drop any stale pending timer — the next move re-arms it
      }
    },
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
      for (const el of chromeEls) {
        for (const ev of ["pointerenter", "mouseenter"]) el.removeEventListener(ev, onChromeEnter);
        for (const ev of ["pointerleave", "mouseleave"]) el.removeEventListener(ev, onChromeLeave);
      }
      window.removeEventListener("blur", onWindowBlur);
      hide();
      bar.remove();
    },
  };
}
