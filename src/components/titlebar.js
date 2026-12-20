// Custom window chrome: a frameless title bar (app icon + name on the left,
// minimize / maximize-restore / close controls on the right) that replaces
// the native OS title bar. The window itself is created undecorated (see
// tauri.conf.json) — this module draws the bar inside the webview so it works
// identically in every build (AppImage, deb, macOS, Windows).
//
// Markup is built by `titlebarMarkup` (pure, testable); events are wired in
// `createTitlebar` with injected callbacks, mirroring the overlay/landing
// pattern. The bar is NOT per-screen — it lives outside the #app container,
// which screens replace, so it persists across landing/viewer switches.
//
// In fullscreen the bar is hidden (like the native frame) and the shell gets
// no rounded corners — both are driven by one class on #shell.

import appIconMarkup from "../assets/icons/app-icon.svg?raw";
import { icon } from "../icons.js";
// PT-38: modifier-key naming in the close-button tooltip (Cmd on macOS,
// Ctrl elsewhere).
import { primaryModifierName } from "../platform.js";

export const TITLEBAR_CLASS = "titlebar";
const BRAND_CLASS = "titlebar-brand";
const CONTROLS_CLASS = "titlebar-controls";
const MINIMIZE_CLASS = "titlebar-minimize";
const MAXIMIZE_CLASS = "titlebar-maximize";
const CLOSE_CLASS = "titlebar-close";
export const FULLSCREEN_CLASS = "window-fullscreen";

/** Markup for the title bar (pure, testable). The maximize button starts in
 * "maximize" state; `createTitlebar` updates it to the live window state.
 * `platform` (PT-38) names the primary modifier in the close tooltip — Cmd on
 * macOS, Ctrl elsewhere. */
export function titlebarMarkup(platform) {
  const mod = primaryModifierName(platform);
  return `
    <div class="${BRAND_CLASS}"><span class="titlebar-icon" aria-hidden="true">${appIconMarkup}</span><span class="titlebar-name">PicTrain</span></div>
    <div class="${CONTROLS_CLASS}" role="group" aria-label="Window controls">
      <button class="titlebar-btn ${MINIMIZE_CLASS}" type="button" aria-label="Minimize window" title="Minimize">${icon("minus")}</button>
      <button class="titlebar-btn ${MAXIMIZE_CLASS}" type="button" aria-label="Maximize window" title="Maximize">${icon("window-maximize")}</button>
      <button class="titlebar-btn ${CLOSE_CLASS}" type="button" aria-label="Close window" title="Close (${mod}+Q)">${icon("close")}</button>
    </div>`;
}

function isButtonTarget(event) {
  return event.target instanceof Element && Boolean(event.target.closest?.("button"));
}

/**
 * Renders the title bar into `shell` (the #shell wrapper) and wires it.
 *
 * Options:
 * - `onMinimize` / `onClose`: called when the minimize/close buttons are clicked.
 * - `onToggleMaximize`: called when the maximize button is clicked OR the bar is
 *   double-clicked. Called with no arguments — the caller reads live window state
 *   (and updates the icon via `setMaximized`).
 * - `onDragStart`: called on mousedown over the drag region (not on buttons) —
 *   starts a native window drag. Drag must never start from a button or a text
 *   selection: it is guarded by `isButtonTarget`.
 * - `platform`: the OS family ("macos" | "linux" | "windows", PT-38) — the
 *   close-button tooltip names the primary modifier accordingly (Cmd on macOS,
 *   Ctrl elsewhere). Omit for the non-macOS naming.
 *
 * Returns an API: `setFullscreen(on)` hides/shows the bar and toggles the
 * `window-fullscreen` class on #shell, and `setMaximized(on)` swaps the
 * maximize/restore icon and aria state. `destroy()` removes listeners and the bar.
 */
export function createTitlebar(shell, { onMinimize, onToggleMaximize, onClose, onDragStart, platform } = {}) {
  if (!shell) throw new Error("Missing #shell element");
  const bar = shell.querySelector(`.${TITLEBAR_CLASS}`);
  if (!bar) throw new Error(`Missing .${TITLEBAR_CLASS} element inside shell`);
  bar.innerHTML = titlebarMarkup(platform);

  const minBtn = bar.querySelector(`.${MINIMIZE_CLASS}`);
  const maxBtn = bar.querySelector(`.${MAXIMIZE_CLASS}`);
  const closeBtn = bar.querySelector(`.${CLOSE_CLASS}`);
  const clickListeners = [];

  function addClick(btn, handler) {
    const listener = () => { if (handler) handler(); };
    btn.addEventListener("click", listener);
    clickListeners.push([btn, listener]);
  }
  addClick(minBtn, onMinimize);
  addClick(closeBtn, onClose);
  // The maximize button both toggles and starts the drag region's sibling: a click
  // on it must not also start a window drag (handled in mousedown below).
  addClick(maxBtn, onToggleMaximize);

  const mousedownListener = (event) => {
    if (isButtonTarget(event) || event.button !== 0) return;
    if (onDragStart) onDragStart();
  };
  const dblclickListener = (event) => {
    if (isButtonTarget(event)) return;
    if (onToggleMaximize) onToggleMaximize();
  };
  bar.addEventListener("mousedown", mousedownListener);
  bar.addEventListener("dblclick", dblclickListener);

  return {
    /** Reflects the live maximized state on the toggle button (icon + label). */
    setMaximized(on) {
      const active = Boolean(on);
      maxBtn.innerHTML = icon(active ? "window-restore" : "window-maximize");
      maxBtn.setAttribute("aria-pressed", String(active));
      maxBtn.setAttribute("aria-label", active ? "Restore window" : "Maximize window");
      maxBtn.setAttribute("title", active ? "Restore" : "Maximize");
    },
    /** Hides the bar and drops rounded corners/shadow in fullscreen. */
    setFullscreen(on) {
      const active = Boolean(on);
      shell.classList.toggle(FULLSCREEN_CLASS, active);
    },
    /** Removes all listeners and the bar's markup. */
    destroy() {
      for (const [btn, listener] of clickListeners) btn.removeEventListener("click", listener);
      bar.removeEventListener("mousedown", mousedownListener);
      bar.removeEventListener("dblclick", dblclickListener);
      bar.innerHTML = "";
      shell.classList.remove(FULLSCREEN_CLASS);
    },
  };
}
