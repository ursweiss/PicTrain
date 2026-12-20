// Image viewer: loads the current image, fits it to the window, supports
// zoom (fit / in / out / reset) and toggles fullscreen. When zoomed past fit,
// the image can be moved around: zoom anchors on the pointer (or stage center,
// configurable), drag to pan, and Ctrl/Shift+Arrow keys move it in small or
// large steps. Pan is always clamped so an image edge can never appear inside
// the window when the image is larger than it. Slideshow mode always shows
// images fitted — zoom and pan are inert there.
//
// Navigation never blanks the stage (PT-26): the outgoing image element is
// moved out of the wrapper and kept visible — the "hold" — until the incoming
// image is loaded *and* paint-ready (the reveal is decode-gated: the load
// event can fire before WebKit has the bitmap rendered, so the hold drops
// only when decode() resolves), so fast navigation shows the previous photo
// instead of a black flash. A small prefetch pool (the immediate neighbors,
// resolved through the same URL converter) makes navigating to a prefetched
// image an instant element promotion, and warms the HEIC transcode cache. A
// single loading spinner appears only when a load takes longer than
// SPINNER_DELAY_MS — blink-fast swaps never show it — and every terminal path
// (settle, failure, unload, supersede, destroy) clears it, so it can never
// get stuck.
//
// The DOM-heavy parts live in `createViewer`; the pure helpers (fitScale,
// effectiveFitScale, maxRenderedScale, maxZoomFor, clampZoom, zoomIn,
// zoomOut, clampPan, anchoredPan) are exported so they can be unit-tested
// without a webview. `createViewer` accepts a `toUrl` converter so tests can
// inject a fake; by default it uses Tauri's `convertFileSrc`.

import { convertFileSrc } from "@tauri-apps/api/core";
import { themeIcon, themeButtonLabel } from "./settings.js";
import { icon } from "./icons.js";
// PT-38: modifier-key naming in the button tooltips (Cmd on macOS, Ctrl else).
import { primaryModifierName } from "./platform.js";

export const MIN_ZOOM = 0.1;
export const ZOOM_STEP = 1.25;

// Hard zoom cap: the rendered scale never exceeds 1600% of the natural size,
// for any image — the usual maximum image viewers offer.
export const MAX_ZOOM_PERCENT = 16;

// Safety boundary: WebKitGTK mis-paints image layers whose device-pixel size
// exceeds ~8192px per axis (the image comes out anisotropically squashed —
// PT-12). The rendered scale is additionally capped so no axis of the rendered
// image ever crosses this layer size, at any device pixel ratio.
export const MAX_RENDERED_LAYER_PX = 8192;

// PT-26: the loading spinner only appears when an image takes longer than
// this to load — a blink-fast swap never shows it. One spinner element, one
// timer; every terminal path (settle, failure, unload, supersede, destroy)
// clears both, so the spinner can never get stuck.
export const SPINNER_DELAY_MS = 400;

// PT-26: the prefetch pool is bounded — the immediate neighbors (next + prev).
const MAX_PREFETCH_ENTRIES = 2;

// PT-26 follow-up: the decode-gated reveal safety valve — if decode() never
// resolves (pathological), reveal anyway after this long, so the stage can
// never wedge with a stuck spinner and a permanently held image.
const DECODE_FALLBACK_MS = 3000;

// Tolerance (±) used to judge whether the image is at one of the two anchor
// zoom levels (fit / original). Rendered scale: ±1% of 100% counts as the
// original level; zoom within ±0.01 of 1 (the exact fit value) counts as fit.
const ZOOM_LEVEL_TOLERANCE = 0.01;

// The selectable slideshow transitions — anything else falls back to "simple".
const TRANSITION_MODES = ["simple", "fade", "slide"];

/**
 * Returns the scale at which a `naturalW` x `naturalH` image fits inside a
 * `stageW` x `stageH` stage (contain). Never returns 0 or NaN.
 */
export function fitScale(stageW, stageH, naturalW, naturalH) {
  const w = Number(stageW);
  const h = Number(stageH);
  const nw = Number(naturalW);
  const nh = Number(naturalH);
  if (!(w > 0 && h > 0 && nw > 0 && nh > 0)) return 1;
  return Math.min(w / nw, h / nh);
}

/**
 * The fit scale actually used for rendering and display: the raw contain
 * scale, clamped at 1 — an image that is smaller than the stage must never
 * be upscaled. This is what every rendered scale and percent readout derives
 * from, so the footer always matches what is on screen.
 */
export function effectiveFitScale(stageW, stageH, naturalW, naturalH) {
  return Math.min(fitScale(stageW, stageH, naturalW, naturalH), 1);
}

/**
 * The maximum rendered scale (CSS px per natural px) allowed for an image of
 * the given natural size: the hard 1600% cap (`MAX_ZOOM_PERCENT`), and the
 * 8192-device-px layer cap (`MAX_RENDERED_LAYER_PX`) — WebKitGTK mis-paints
 * image layers bigger than that, so a large image caps below 1600%. The
 * device pixel ratio matters: the layer's device pixels are what gets
 * rasterized, so on a HiDPI display the CSS-px cap shrinks accordingly.
 */
export function maxRenderedScale(naturalW, naturalH, dpr = 1) {
  const nw = Number(naturalW);
  const nh = Number(naturalH);
  if (!(nw > 0 && nh > 0)) return MAX_ZOOM_PERCENT;
  const d = Number(dpr);
  const deviceDpr = Number.isFinite(d) && d > 0 ? d : 1;
  const layerCap = MAX_RENDERED_LAYER_PX / (Math.max(nw, nh) * deviceDpr);
  return Math.min(MAX_ZOOM_PERCENT, layerCap);
}

/**
 * The maximum zoom multiplier (relative to fit) for an image rendered at
 * `fit`: the rendered-scale cap (`maxRenderedScale`) divided through by fit,
 * never below `MIN_ZOOM` (fit itself stays reachable).
 */
export function maxZoomFor(fit, naturalW, naturalH, dpr = 1) {
  const f = Number(fit);
  const base = Number.isFinite(f) && f > 0 ? f : 1;
  return Math.max(MIN_ZOOM, maxRenderedScale(naturalW, naturalH, dpr) / base);
}

/**
 * Clamps a zoom level into [MIN_ZOOM, max]. 1 means "fit". `max` is the
 * image-aware bound from `maxZoomFor`; invalid or missing bounds fall back to
 * the percent cap so a stray call can never escape the hard maximum.
 */
export function clampZoom(zoom, max) {
  const n = Number(zoom);
  if (!Number.isFinite(n)) return 1;
  const m = Number(max);
  const upper = Number.isFinite(m) && m > MIN_ZOOM ? m : MAX_ZOOM_PERCENT;
  return Math.min(Math.max(n, MIN_ZOOM), upper);
}

/** Zooms in one step (1.25x), clamped to [MIN_ZOOM, max]. */
export function zoomIn(zoom, max) {
  return clampZoom(Number(zoom) * ZOOM_STEP, max);
}

/** Zooms out one step (1/1.25x), clamped to [MIN_ZOOM, max]. */
export function zoomOut(zoom, max) {
  return clampZoom(Number(zoom) / ZOOM_STEP, max);
}

/**
 * Clamps a pan offset (in px, relative to the centered position) so no image
 * edge can appear inside the stage when the rendered image is larger than it:
 * `|panX| <= (imgW - stageW) / 2` and `|panY| <= (imgH - stageH) / 2` — when
 * the image fits in a dimension, that axis is forced to centered (0). Non-finite
 * offsets are treated as 0. This is the single source of truth for both drag
 * panning and keyboard panning, so every path obeys the same rule.
 */
export function clampPan(panX, panY, stageW, stageH, imgW, imgH) {
  const maxX = Math.max(0, (Number(imgW) - Number(stageW)) / 2);
  const maxY = Math.max(0, (Number(imgH) - Number(stageH)) / 2);
  const x = Number(panX);
  const y = Number(panY);
  const nx = Math.min(maxX, Math.max(-maxX, Number.isFinite(x) ? x : 0));
  const ny = Math.min(maxY, Math.max(-maxY, Number.isFinite(y) ? y : 0));
  return { panX: nx === 0 ? 0 : nx, panY: ny === 0 ? 0 : ny };
}

/**
 * Computes the UNCLAMPED pan that keeps the content point under the anchor
 * (stage coordinates) fixed while zooming from `zoomFrom` to `zoomTo`.
 * The caller applies clampPan afterwards — the edge constraint wins over the
 * anchor (a panned image may not leave a gap, even if it moves the content
 * point slightly off the pointer). Returns zero pan for degenerate input.
 */
export function anchoredPan({ stageW, stageH, naturalW, naturalH, fit, zoomFrom, zoomTo, panX, panY, anchorX, anchorY }) {
  const s1 = Number(fit) * Number(zoomFrom);
  const s2 = Number(fit) * Number(zoomTo);
  if (!(stageW > 0 && stageH > 0 && naturalW > 0 && naturalH > 0 && s1 > 0 && s2 > 0)) {
    return { panX: 0, panY: 0 };
  }
  const w1 = naturalW * s1;
  const h1 = naturalH * s1;
  const w2 = naturalW * s2;
  const h2 = naturalH * s2;
  // Current top-left of the rendered image (centered + pan).
  const left1 = (stageW - w1) / 2 + Number(panX || 0);
  const top1 = (stageH - h1) / 2 + Number(panY || 0);
  // Content point (natural units, relative to the image's top-left) under the anchor.
  const contentX = (Number(anchorX) - left1) / s1;
  const contentY = (Number(anchorY) - top1) / s1;
  // New top-left that places the same content point at the anchor after zoom.
  const left2 = Number(anchorX) - contentX * s2;
  const top2 = Number(anchorY) - contentY * s2;
  return {
    panX: left2 - (stageW - w2) / 2,
    panY: top2 - (stageH - h2) / 2,
  };
}

export function defaultToUrl(path) {
  return convertFileSrc(path);
}

/** Toggles the current window between fullscreen and normal. Returns the new state. */
export async function toggleFullscreen() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  const next = !(await win.isFullscreen());
  await win.setFullscreen(next);
  return next;
}

/**
 * Builds the viewer UI inside `root` and returns an API for it.
 *
 * Options:
 * - `onPrev` / `onNext`: called when the on-screen arrow buttons are clicked.
 * - `onError`: called with the image path when the image fails to load.
 * - `toUrl`: converts a file path into a webview URL (default: convertFileSrc).
 *   May return a Promise (e.g. the HEIC transcode resolver in `main.js`,
 *   PT-23) or `null` on failure — a null/rejected resolution surfaces through
 *   `onError`, like a failed image load.
 * The full-size image is always loaded (there is no backend preview pipeline) —
 * fit mode and zoomed-in mode render the same source. The original dimensions
 * are read off the loaded image itself; WebKit applies EXIF orientation.
 * - `onToggleTheme`: called when the theme quick-cycle button is clicked.
 * - `theme`: the theme shown on the quick-cycle button (default "system").
 * - `platform`: the OS family ("macos" | "linux" | "windows", PT-38) — the
 *   button tooltips name the primary modifier accordingly (Cmd on macOS,
 *   Ctrl elsewhere). Omit for the non-macOS naming.
 * - `fullscreen`: whether the window is currently in fullscreen (default
 *   false) — drives the fullscreen button's icon and label.
 * - `onUnload`: called when the home (unload) button is clicked.
 * - `transition`: the slideshow transition applied when the image changes in
 *   slideshow mode ("simple", "fade" or "slide" — anything else falls back to
 *   "simple"). Transitions only animate in slideshow mode; browsing navigation
 *   swaps without animation. In both modes the outgoing image stays on screen
 *   until the incoming one has loaded (PT-26 hold-last-frame), so navigation
 *   never blanks the stage.
 * - `transitionDurationMs`: the transition duration in milliseconds (default
 *   500). The transition is excluded from the slideshow interval — the engine
 *   schedules the next slide `interval + duration` after the previous tick.
 * - `zoomAnchor`: "mouse" (default) or "center". Zoom anchors on the pointer
 *   when it is inside the window (falling back to stage center otherwise), or
 *   always on the stage center. Ignored while in slideshow mode — slideshow
 *   always shows images fitted, so zoom and pan are inert there.
 * - `getNeighborPaths`: called with the settled item after each successful
 *   load; returns the paths to prefetch (the immediate neighbors). PT-26: the
 *   viewer resolves them through `toUrl` (warming the HEIC transcode cache)
 *   and loads them into a small pool — navigating to a pooled image promotes
 *   it directly, with no fetch wait. Prefetch only runs when the viewer has
 *   settled, so a fast fling never triggers a per-skipped-image transcode.
 *   Omit to disable prefetching.
 */
export function createViewer(root, { onPrev, onNext, onError, onWheel, onSettings, onUnload, toUrl, onToggleTheme, theme = "system", platform, fullscreen = false, transition = "simple", transitionDurationMs: initialTransitionDurationMs = 500, zoomAnchor: initialZoomAnchor = "mouse", getNeighborPaths = null } = {}) {
  if (!root) throw new Error("Missing viewer root element");

  const converter = toUrl ?? defaultToUrl;
  // PT-38: the primary-modifier name for the button tooltips (Cmd on macOS,
  // Ctrl elsewhere) — resolved once per viewer instance.
  const mod = primaryModifierName(platform);

  root.innerHTML = `
    <div class="viewer">
      <div class="viewer-stage">
        <div class="viewer-image-wrap"><img class="viewer-image" alt="" draggable="false" /></div>
      </div>
      <div class="viewer-topbar">
        <button class="viewer-home" type="button" aria-label="Unload images" title="Unload images (${mod}+Backspace)">${icon("home")}</button>
      </div>
      <div class="viewer-chrome-bottom">
        <div class="viewer-thumbnails"></div>
        <footer class="viewer-bar">
          <div class="viewer-meta">
            <span class="viewer-counter"></span>
            <span class="viewer-name"></span>
          </div>
          <div class="viewer-zoom">
            <button class="viewer-btn viewer-zoom-out" type="button" aria-label="Zoom out" title="Zoom out (- / ${mod}+-)">${icon("minus")}</button>
            <button class="viewer-btn viewer-zoom-percent" type="button" aria-label="Toggle fit / original zoom" title="Toggle fit / original zoom (.)">—</button>
            <button class="viewer-btn viewer-zoom-in" type="button" aria-label="Zoom in" title="Zoom in (+ / ${mod}+=)">${icon("plus")}</button>
          </div>
          <div class="viewer-controls">
            <button class="viewer-btn viewer-theme" type="button" aria-label="${themeButtonLabel(theme)}" title="${themeButtonLabel(theme)}">${themeIcon(theme)}</button>
            <button class="viewer-btn viewer-settings" type="button" aria-label="Settings" title="Settings (${mod}+,)">${icon("settings")}</button>
            <button class="viewer-btn viewer-fullscreen" type="button" aria-pressed="${fullscreen}" aria-label="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"}" title="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"} (F / ${mod}+F)">${icon(fullscreen ? "exit-fullscreen" : "fullscreen")}</button>
          </div>
        </footer>
      </div>
      <button class="viewer-arrow viewer-arrow-prev" type="button" aria-label="Previous image" title="Previous (ArrowLeft)">${icon("prev")}</button>
      <button class="viewer-arrow viewer-arrow-next" type="button" aria-label="Next image" title="Next (ArrowRight)">${icon("next")}</button>
      <div class="viewer-preload" aria-hidden="true"></div>
      <div class="viewer-loading" aria-hidden="true">${icon("spinner")}</div>
    </div>
  `;

  const stage = root.querySelector(".viewer-stage");
  const wrap = root.querySelector(".viewer-image-wrap");
  // The wrapper image element churns across swaps (PT-26 hold-last-frame):
  // the displayed element moves out to the hold role and a fresh element
  // takes the slot — hence `let`.
  let img = root.querySelector(".viewer-image");
  const counter = root.querySelector(".viewer-counter");
  const name = root.querySelector(".viewer-name");
  const prevBtn = root.querySelector(".viewer-arrow-prev");
  const nextBtn = root.querySelector(".viewer-arrow-next");
  const zoomInBtn = root.querySelector(".viewer-zoom-in");
  const zoomOutBtn = root.querySelector(".viewer-zoom-out");
  const zoomPercent = root.querySelector(".viewer-zoom-percent");
  const fullscreenBtn = root.querySelector(".viewer-fullscreen");
  const settingsBtn = root.querySelector(".viewer-settings");
  const themeBtn = root.querySelector(".viewer-theme");
  const homeBtn = root.querySelector(".viewer-home");

  // Pan offset in px relative to the centered position (clamped by render).
  let panX = 0;
  let panY = 0;
  // Zoom anchor mode ("mouse" | "center") — see the option doc.
  let zoomAnchor = initialZoomAnchor === "center" ? "center" : "mouse";
  // Last known pointer position (stage coords) — the zoom anchor when inside.
  const pointer = { x: 0, y: 0, inside: false };
  // Drag-pan state (pointer captured on the wrapper).
  let dragging = null;
  // Set after a real drag so the trailing double-click does not reset zoom.
  let suppressNextDblClick = false;
  // The last rendered geometry of the current image (used for the hold element).
  let lastRendered = null;

  let zoom = 1;
  let natural = { width: 0, height: 0 };
  let isSlideshow = false;
  let transitionMode = TRANSITION_MODES.includes(transition) ? transition : "simple";
  let transitionDurationMs =
    Number.isFinite(initialTransitionDurationMs) && initialTransitionDurationMs >= 0 ? initialTransitionDurationMs : 500;

  // PT-26 — hold-last-frame swap state:
  // `pending` is the in-flight item change (null when settled); `holdEl` is
  // the outgoing image element, moved out of the wrapper and kept visible
  // until the incoming image has loaded — navigation never blanks the stage.
  // `imgReady` tracks whether the wrapper's image is fully loaded (settled).
  let pending = null; // { generation, animate, direction }
  let pendingItem = null; // the item being loaded (drives the prefetch on settle)
  let holdEl = null; // the displayed outgoing image (a stage child)
  let imgReady = false; // the wrapper image shows a settled image
  // A decode-gated reveal is in flight: the load settled, but the swap is not
  // on screen yet (the hold still covers the stage). isBusy() counts this too,
  // so held-key repeats cannot slip through the window and supersede the
  // reveal before it runs (PT-26).
  let revealPending = false;
  let currentItem = null; // the settled item (drives the neighbor prefetch)
  let currentItemPath = null; // the path of the current item (item-change checks, prefetch dedupe)
  // The last navigation direction ("next" | "prev" | null) — drives the
  // direction-aware prefetch depth (look 2 ahead while holding a direction).
  let lastDirection = null;

  // PT-26 — the loading spinner: one element, one timer (see SPINNER_DELAY_MS).
  const spinnerEl = root.querySelector(".viewer-loading");
  let spinnerTimer = null;

  // PT-26 — neighbor prefetch pool: path → { el, complete, adopted } (bounded
  // FIFO). The elements live in the offscreen preload container.
  const preloadBox = root.querySelector(".viewer-preload");
  const pool = new Map();

  // The leaving image (the hold element once it starts animating out) and its
  // cleanup timer.
  let exitTimer = null;
  // The full-size URL of the current item (always — there is no preview pipeline).
  let currentFullUrl = null;
  let loadGeneration = 0;

  // The initial wrapper image gets the same load/error wiring as any element
  // that takes the slot (the handlers are bound to the element — see
  // attachImageHandlers).
  attachImageHandlers(img);

  function clearExitTimer() {
    if (exitTimer !== null) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
  }

  /**
   * Returns the actual rendered scale relative to the original image's
   * natural size (clamped fit * zoom), or null when the original size is
   * unknown (image still loading). This is what the zoom percent displays —
   * it always matches what is on screen, since a small image is never
   * upscaled past 100%.
   */
  function currentScale() {
    if (!natural.width || !natural.height) return null;
    const rect = stage.getBoundingClientRect();
    const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
    return fit * zoom;
  }

  /** The device pixel ratio — WebKit rasterizes image layers in device px, so the layer cap scales with it. */
  function currentDpr() {
    const d = window.devicePixelRatio;
    return Number.isFinite(d) && d > 0 ? d : 1;
  }

  /**
   * The image-aware zoom bound for the current image: the rendered-scale cap
   * (hard 1600% + the 8192-device-px layer boundary) converted through the
   * current fit into a zoom multiplier. Every zoom path clamps against this,
   * so the rendered image can never cross the layer boundary WebKitGTK
   * mis-paints (PT-12).
   */
  function currentMaxZoom() {
    const rect = stage.getBoundingClientRect();
    const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
    return maxZoomFor(fit, natural.width, natural.height, currentDpr());
  }

  /** Shows the current zoom as a percentage (e.g. "62%") — the percent button is
   *  a toggle (fit ↔ original), so its aria-label stays in sync with the level. */
  function updateZoomPercent() {
    const scale = currentScale();
    if (scale === null) {
      zoomPercent.textContent = "—";
      zoomPercent.setAttribute("aria-label", "Toggle fit / original zoom");
      return;
    }
    const text = `${Math.round(scale * 100)}%`;
    zoomPercent.textContent = text;
    zoomPercent.setAttribute("aria-label", `Zoom ${text} — toggle fit / original zoom`);
  }

  /** The zoom anchor point in stage coordinates: the pointer (clamped to the
   *  stage) when it is inside the window and "mouse" mode is active — otherwise
   *  the center of the stage (also the fallback when the pointer is outside). */
  function resolveZoomAnchor(rect) {
    if (zoomAnchor === "mouse" && pointer.inside) {
      return {
        x: Math.min(Math.max(pointer.x, 0), rect.width),
        y: Math.min(Math.max(pointer.y, 0), rect.height),
      };
    }
    return { x: rect.width / 2, y: rect.height / 2 };
  }

  // Re-renders the image wrapper: explicit size from fit * zoom, centered plus
  // pan (clamped so no image edge can appear inside the stage), and toggles
  // the grab cursor when there is room to pan. Also refreshes the percent readout.
  function render() {
    const rect = stage.getBoundingClientRect();
    if (!natural.width || !natural.height) {
      wrap.style.visibility = "hidden";
      stage.classList.remove("can-pan");
      lastRendered = null;
      updateZoomPercent();
      return;
    }
    const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
    // Re-clamp after window/DPR changes could push the current zoom past the
    // layer boundary (PT-12): a larger window (higher fit) or a move to a
    // HiDPI display shrinks the cap, and the zoom must follow it down.
    const maxZoom = maxZoomFor(fit, natural.width, natural.height, currentDpr());
    if (zoom > maxZoom) zoom = maxZoom;
    const scale = fit * zoom;
    const imgW = Math.max(1, Math.round(natural.width * scale));
    const imgH = Math.max(1, Math.round(natural.height * scale));
    const clamped = clampPan(panX, panY, rect.width, rect.height, imgW, imgH);
    panX = clamped.panX;
    panY = clamped.panY;
    const left = Math.round((rect.width - imgW) / 2 + panX);
    const top = Math.round((rect.height - imgH) / 2 + panY);
    wrap.style.visibility = "";
    wrap.style.width = `${imgW}px`;
    wrap.style.height = `${imgH}px`;
    wrap.style.transform = `translate(${left}px, ${top}px)`;
    stage.classList.toggle("can-pan", imgW > rect.width || imgH > rect.height);
    lastRendered = { left, top, width: imgW, height: imgH };
    updateZoomPercent();
  }

  // --- Swap machinery (PT-26 hold-last-frame) --------------------------------

  // Creates an image element for the wrapper slot. The load/error handlers
  // are bound to the element: when it later leaves the wrapper slot (it
  // becomes the hold, or is superseded), its handlers go inert (`el !== img`)
  // instead of acting on a stale swap.
  function createImageEl() {
    const el = document.createElement("img");
    el.className = "viewer-image";
    el.alt = "";
    el.draggable = false;
    attachImageHandlers(el);
    return el;
  }

  function attachImageHandlers(el) {
    el.addEventListener("load", () => {
      if (el !== img) return; // the element left the wrapper slot — not ours
      onImageLoad(el);
    });
    el.addEventListener("error", () => {
      if (el !== img) return;
      onImageError(el);
    });
  }

  function onImageLoad(el) {
    if (!pending || pending.generation !== loadGeneration) {
      // A stray/reload event on a settled image (same URL, re-decoded): keep
      // the natural size in sync and re-render — never completes a swap.
      if (currentFullUrl && el.getAttribute("src") === currentFullUrl) {
        natural = { width: el.naturalWidth, height: el.naturalHeight };
      }
      render();
      return;
    }
    completeSwap();
  }

  function onImageError() {
    // The image failed — the held image (if any) stays on screen: a failed
    // load never blanks the stage and never breaks navigation (PT-26).
    failFullUrlLoad();
  }

  // The incoming image has loaded (or was promoted from the prefetch pool):
  // reveal it, release the hold, stop the spinner and warm the neighbors.
  // The reveal is decode-gated (PT-26 follow-up): the load event can fire
  // before WebKit has the bitmap paint-ready — revealing the wrapper and
  // dropping the hold in that moment exposes an unpainted (black) frame.
  // decode() resolves when the image is ready for the renderer, so the hold
  // (and the spinner) stay until then — the stage switches exactly once, and
  // only when the new image can actually be shown. A superseded view skips
  // the reveal entirely (the current swap owns the stage now).
  function completeSwap() {
    const { animate } = pending;
    const generation = pending.generation;
    pending = null;
    currentItem = pendingItem;
    pendingItem = null;
    schedulePrefetch();

    let revealed = false;
    const reveal = () => {
      if (revealed || generation !== loadGeneration) return;
      revealed = true;
      revealPending = false; // the swap is on screen — isBusy goes false
      imgReady = true;
      natural = { width: img.naturalWidth, height: img.naturalHeight };
      zoom = 1;
      panX = 0;
      panY = 0;
      render();
      if (img.classList.contains("is-entering")) {
        void img.offsetWidth; // force a reflow so the snapped entry state applies first
        img.classList.remove("is-entering");
      }
      releaseHold(animate);
      stopSpinner();
    };
    if (typeof img.decode === "function") {
      // The reveal waits for the decode — the swap is not on screen yet, so
      // isBusy stays true until the reveal runs (held-key repeats must not
      // slip through the window and supersede it).
      revealPending = true;
      // Safety: a decode that never resolves must not wedge the stage —
      // reveal anyway after a generous fallback (a brief gap beats a stuck
      // spinner and a permanently held image).
      let fallback = null;
      const settle = () => {
        if (fallback !== null) clearTimeout(fallback);
        reveal();
      };
      fallback = setTimeout(settle, DECODE_FALLBACK_MS);
      img.decode().then(settle, settle);
    } else {
      reveal(); // no decode support (jsdom) — the immediate reveal
    }
  }

  // Releases the held outgoing image: animated mode fades/slides it out for
  // the transition duration; browsing mode removes it right away.
  function releaseHold(animate) {
    if (!holdEl) return;
    if (animate) {
      holdEl.classList.add("is-leaving");
      exitTimer = setTimeout(() => {
        if (holdEl) {
          holdEl.remove();
          holdEl = null;
        }
        exitTimer = null;
      }, transitionDurationMs + 50);
    } else {
      holdEl.remove();
      holdEl = null;
    }
  }

  // Moves the currently displayed image out of the wrapper — it becomes the
  // hold that covers the stage while the incoming image loads (PT-26). The
  // element itself is reused: it is already loaded, so there is no refetch
  // and no blank frame (unlike a fresh clone of the old URL). A fresh image
  // element takes the wrapper slot for the incoming target.
  function moveDisplayedToHold() {
    clearExitTimer(); // a running exit animation ends — its element may become the hold
    if (imgReady && img.getAttribute("src")) {
      // The wrapper image is displaying — supersede any stale hold element
      // (mid-exit from an interrupted transition) with it.
      if (holdEl) holdEl.remove();
      holdEl = img;
      const geometry = lastRendered ? { ...lastRendered } : null;
      holdEl.classList.remove("viewer-image");
      holdEl.classList.add("viewer-image-exit");
      // The outgoing element must not keep any entry state from a swap that
      // never completed (PT-8: stale transition state must never leak).
      holdEl.classList.remove("is-entering");
      holdEl.style.removeProperty("--slide-enter");
      holdEl.style.removeProperty("--enter-opacity");
      holdEl.style.removeProperty("--slide-exit");
      holdEl.style.removeProperty("--exit-opacity");
      holdEl.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
      if (geometry) {
        holdEl.style.left = `${geometry.left}px`;
        holdEl.style.top = `${geometry.top}px`;
        holdEl.style.width = `${geometry.width}px`;
        holdEl.style.height = `${geometry.height}px`;
      }
      stage.insertBefore(holdEl, wrap);
      img = createImageEl();
      wrap.appendChild(img);
      imgReady = false;
      return;
    }
    if (holdEl) {
      // A hold already covers the stage (a previous swap still in flight, or
      // a failed load): keep displaying it; snap a mid-exit hold back to
      // fully visible and drop its stale exit state (PT-8).
      holdEl.classList.remove("is-leaving");
      holdEl.style.removeProperty("--slide-exit");
      holdEl.style.removeProperty("--exit-opacity");
      holdEl.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
      return;
    }
    // Nothing displayed (first load / after unload): the wrapper image is
    // reused as-is for the incoming target.
    imgReady = false;
  }

  // Applies the incoming element's swap state: the snapped entry state for an
  // animated slideshow swap (revealed on load), or a clean slate for
  // browsing/simple swaps. Running on the target element at item-change time
  // keeps stale transition state impossible (PT-8).
  function applySwapState(el, { animate, direction }) {
    el.classList.remove("is-entering");
    el.style.removeProperty("--slide-enter");
    el.style.removeProperty("--enter-opacity");
    el.style.removeProperty("--transition-duration");
    if (!animate) return;
    el.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
    el.classList.add("is-entering");
    if (transitionMode === "slide") {
      const distance = slideDistance();
      el.style.setProperty("--slide-enter", direction === "prev" ? `${-distance}px` : `${distance}px`);
      // The slide is a pure translation — no fade.
      el.style.setProperty("--enter-opacity", "1");
    }
  }

  // Surfaces a failed full-size load (a null/rejected `toUrl` resolution or a
  // broken image — PT-23/PT-26). Whatever is on screen stays: a failed load
  // never blanks the stage and never breaks navigation.
  function failFullUrlLoad() {
    pending = null;
    pendingItem = null;
    stopSpinner();
    currentFullUrl = null;
    img.classList.remove("is-entering");
    img.style.removeProperty("--slide-enter");
    img.style.removeProperty("--enter-opacity");
    if (holdEl || !imgReady) {
      // The failed target took over the wrapper (a broken image after the
      // hold moved out) or nothing was displaying: hide the wrapper — the
      // hold (if any) still covers the stage.
      imgReady = false;
      natural = { width: 0, height: 0 };
      render();
    }
    // else: a resolver failure before the target was placed — the wrapper
    // still displays the settled outgoing image; leave it untouched.
    if (onError) onError(img.alt || "image");
  }

  // --- Loading spinner (PT-26) ------------------------------------------------

  function startSpinnerTimer() {
    stopSpinnerTimer();
    spinnerTimer = setTimeout(() => {
      spinnerTimer = null;
      spinnerEl.classList.add("is-visible");
      spinnerEl.setAttribute("aria-hidden", "false");
    }, SPINNER_DELAY_MS);
  }

  function stopSpinnerTimer() {
    if (spinnerTimer !== null) {
      clearTimeout(spinnerTimer);
      spinnerTimer = null;
    }
  }

  function stopSpinner() {
    stopSpinnerTimer();
    spinnerEl.classList.remove("is-visible");
    spinnerEl.setAttribute("aria-hidden", "true");
  }

  // --- Neighbor prefetch (PT-26) ----------------------------------------------

  // True while a swap is replacing a displayed image — zoom/pan are frozen
  // then (they would act on the dying image and be reset anyway). A first
  // load with nothing displayed is not frozen (there is no displayed image
  // to protect — the legacy behavior applies).
  function swapPending() {
    return pending !== null && (imgReady || holdEl !== null);
  }

  // After each settled image, the prefetch paths are resolved and loaded into
  // the pool. Navigating to a pooled image promotes it directly — the asset
  // protocol is not webview-cacheable, so the pool is the only way a prefetch
  // can make a swap instant. For HEIC the resolution also warms the backend
  // transcode cache — the expensive part. The callback receives the settled
  // item and the last navigation direction, so the caller can look 2 ahead
  // while a direction is being held (the target is then fully warm — fetched
  // and decoded — before it is needed). Pool elements get their decode warm-
  // up fired at load time (see prefetchPath), overlapping the decode with
  // the current image's display time. Prefetch runs only when the viewer has
  // settled: during a fast fling nothing settles, so no per-skipped-image
  // transcode storm.
  function schedulePrefetch() {
    if (typeof getNeighborPaths !== "function" || !currentItem) return;
    let paths;
    try {
      paths = getNeighborPaths(currentItem, lastDirection);
    } catch {
      return; // the caller's problem must never break the viewer
    }
    if (!Array.isArray(paths)) return;
    const generation = loadGeneration;
    for (const path of paths) {
      if (!path || typeof path !== "string") continue;
      if (path === currentItemPath) continue;
      if (pool.has(path)) continue; // complete or in flight
      while (pool.size >= MAX_PREFETCH_ENTRIES) evictOldest();
      prefetchPath(path, generation);
    }
  }

  function prefetchPath(path, generation) {
    const entry = { el: null, complete: false, adopted: false };
    pool.set(path, entry);
    const resolved = converter(path);
    Promise.resolve(resolved).then(
      (url) => {
        // Superseded by a newer view, or the entry was consumed (adopted /
        // promoted) — never touch the element again.
        if (generation !== loadGeneration || pool.get(path) !== entry || entry.adopted) return;
        if (!url) {
          dropPoolEntry(path, entry);
          return;
        }
        const el = document.createElement("img");
        el.className = "viewer-preload-image";
        el.alt = "";
        el.draggable = false;
        el.addEventListener("load", () => {
          if (entry.adopted) return; // promoted into the wrapper — the swap handlers own it now
          if (generation !== loadGeneration || pool.get(path) !== entry) {
            dropPoolEntry(path, entry); // superseded or consumed — never touch it again
            return;
          }
          entry.complete = true;
          // Decode warm-up: decode in the background now, while the current
          // image is still on screen — a promotion later finds the bitmap
          // ready and the decode-gated reveal resolves instantly instead of
          // paying the full decode at promotion time. Fire-and-forget: a
          // rejection (or no decode support) simply leaves the promotion to
          // decode on demand. Memory: the decoded bitmap is held for the
          // pooled element — bounded by the pool cap, freed on eviction and
          // destroy.
          if (typeof el.decode === "function") {
            el.decode().catch(() => {});
          }
        });
        el.addEventListener("error", () => {
          if (entry.adopted) return;
          dropPoolEntry(path, entry);
        });
        preloadBox.appendChild(el);
        entry.el = el;
        el.src = url;
      },
      () => dropPoolEntry(path, entry),
    );
  }

  function dropPoolEntry(path, entry) {
    if (pool.get(path) === entry) pool.delete(path);
    if (entry.el && !entry.adopted) {
      entry.el.remove();
    }
    entry.el = null;
    entry.complete = false;
  }

  function evictOldest() {
    const oldest = pool.keys().next();
    if (oldest.done) return;
    dropPoolEntry(oldest.value, pool.get(oldest.value));
  }

  function setZoom(z) {
    // Slideshow mode always shows images fitted — zoom is inert there.
    if (isSlideshow) {
      zoom = 1;
      panX = 0;
      panY = 0;
      render();
      return zoom;
    }
    // PT-26: frozen while a swap is replacing a displayed image — the zoom
    // would act on the dying image and be reset when the new one lands.
    if (swapPending()) return zoom;
    const next = clampZoom(z, currentMaxZoom());
    if (natural.width && natural.height && next !== zoom) {
      const rect = stage.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
        const anchor = resolveZoomAnchor(rect);
        // Keep the content point under the anchor fixed while zooming —
        // render() clamps pan to the edge constraint afterwards.
        const p = anchoredPan({
          stageW: rect.width,
          stageH: rect.height,
          naturalW: natural.width,
          naturalH: natural.height,
          fit,
          zoomFrom: zoom,
          zoomTo: next,
          panX,
          panY,
          anchorX: anchor.x,
          anchorY: anchor.y,
        });
        panX = p.panX;
        panY = p.panY;
      }
    }
    zoom = next;
    render();
    return zoom;
  }

  /**
   * Sets the zoom so the image is rendered at its natural size (100%):
   * fit * zoom === 1 → zoom === 1 / fit. No-op while the image has no
   * known natural size (not loaded yet). The zoom stays clamped to the
   * same MIN/MAX bounds as the other zoom levels.
   */
  function zoomToOriginal() {
    if (!natural.width || !natural.height) return;
    const rect = stage.getBoundingClientRect();
    const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
    setZoom(1 / fit);
  }

  /**
   * Toggles between the two anchor zoom levels — "fit" and "original"
   * (rendered at its natural size, 100%) — with one key:
   * - already at fit → switch to original;
   * - already at original → switch back to fit;
   * - anywhere else (zoomed in or out) → switch to fit first.
   * "At original" is judged by the rendered scale (±1% of 100%); "at fit" by
   * the exact zoom value (zoom === 1). No-op while the image has no known
   * natural size (same as zoomOriginal). Returns the resulting zoom, or
   * undefined when it is a no-op.
   */
  function toggleZoomLevel() {
    if (!natural.width || !natural.height) return;
    const scale = currentScale();
    if (scale !== null && Math.abs(scale - 1) < ZOOM_LEVEL_TOLERANCE) {
      return reset(); // rendered at its natural size — toggle to fit.
    }
    if (Math.abs(zoom - 1) < ZOOM_LEVEL_TOLERANCE) {
      zoomToOriginal(); // at fit — toggle to original.
      return zoom;
    }
    return reset(); // anywhere else — switch to fit first.
  }

  /**
   * The slide distance in pixels: the new image starts with its edge just
   * outside the stage's edge and travels to its resting (centered) spot —
   * the distance the new image must travel to enter from the edge is half
   * the stage width plus half the image width.
   */
  function slideDistance() {
    const stageWidth = stage.clientWidth || stage.getBoundingClientRect().width || 0;
    // The outgoing image's rendered width decides the travel distance — once
    // the swap started the hold element carries it (the incoming element is
    // not laid out yet).
    const imgWidth = holdEl ? holdEl.clientWidth || 0 : img.clientWidth || 0;
    return Math.round((stageWidth + imgWidth) / 2);
  }

  function setItem(item, { index = 0, total = 0, direction = null } = {}) {
    const prevPath = currentItemPath;
    const itemChanged = (!item && !!prevPath) || (!!item && item.path !== prevPath);
    img.alt = item ? item.name ?? "" : "";
    counter.textContent = total > 0 ? `${index + 1} / ${total}` : "";
    name.textContent = item ? item.name ?? "" : "";

    // Same item re-set (slideshow play/pause, a setting change, a render
    // triggered by an unrelated update): keep the zoom and the loaded image —
    // only the counter/name changed. Resetting zoom here would snap the
    // image back to fit every time the caller re-renders.
    if (!itemChanged) {
      return item;
    }

    const generation = ++loadGeneration;
    pendingItem = item;
    // A new item change supersedes any pending reveal — the new swap manages
    // its own reveal state (the stale one is generation-guarded anyway).
    revealPending = false;

    // The unload path: everything down, immediately.
    if (!item) {
      pending = null;
      pendingItem = null;
      currentItem = null;
      currentItemPath = null;
      lastDirection = null;
      clearExitTimer();
      if (holdEl) {
        holdEl.remove();
        holdEl = null;
      }
      stopSpinner();
      imgReady = false;
      img.removeAttribute("src");
      currentFullUrl = null;
      natural = { width: 0, height: 0 };
      zoom = 1;
      panX = 0;
      panY = 0;
      render();
      return item;
    }

    currentItemPath = item.path;
    lastDirection = direction; // drives the direction-aware prefetch depth

    // Animate the swap only when we are in slideshow mode, the transition is
    // animated ("fade" / "slide") and the duration is positive. The held
    // outgoing image fades/slides out once the incoming image loads.
    const animate =
      isSlideshow &&
      (transitionMode === "fade" || transitionMode === "slide") &&
      transitionDurationMs > 0;
    pending = { generation, animate, direction };
    // The spinner waits from the moment of navigation — an async HEIC
    // resolution is part of the wait the user perceives.
    startSpinnerTimer();

    // Always load the full-size image (no backend preview pipeline). A sync
    // converter prepares the target right away; an async one (the HEIC
    // transcode resolver, PT-23) resolves in the background — guarded by the
    // generation so a slow resolution of an older item can never clobber the
    // current one. Until the target is ready and loaded the outgoing image
    // keeps displaying — the stage never blanks (PT-26). A null/rejected
    // resolution surfaces through onError.
    const resolved = converter(item.path);
    if (resolved && typeof resolved.then === "function") {
      resolved.then(
        (url) => {
          if (generation !== loadGeneration) return; // a newer item took over
          if (!url) {
            failFullUrlLoad();
            return;
          }
          prepareTarget(url, item);
        },
        () => {
          if (generation === loadGeneration) failFullUrlLoad();
        },
      );
    } else if (resolved) {
      prepareTarget(resolved, item);
    } else {
      failFullUrlLoad();
    }
    return item;
  }

  // The pending item's URL is ready: place the incoming image — promote a
  // prefetched copy (instant), adopt an in-flight prefetch, or use the
  // wrapper slot — hide the wrapper behind the hold, then either complete
  // the swap right away (a prefetched copy is already loaded) or start the
  // load.
  function prepareTarget(url, item) {
    if (!pending || !pendingItem) return; // superseded between resolution and now — defensive
    currentFullUrl = url;

    // A prefetched copy of the target: promote it (complete) or adopt its
    // in-flight element — never fetch the same image twice.
    const pooled = pool.get(item.path);
    let targetEl = null;
    let instant = false;
    if (pooled && pooled.el && pooled.el.getAttribute("src") === url) {
      pooled.adopted = true;
      pool.delete(item.path);
      targetEl = pooled.el;
      instant = pooled.complete;
    } else if (pooled) {
      // Complete but for a stale URL (the source changed under the cache
      // key) — it can never match again; drop it.
      dropPoolEntry(item.path, pooled);
    }

    moveDisplayedToHold();

    // The exit side of an animated slide swap: the held image slides out to
    // the edge (next → left, prev → right) — a pure translation, no fade.
    if (pending.animate && transitionMode === "slide" && holdEl) {
      const distance = slideDistance();
      holdEl.style.setProperty("--slide-exit", pending.direction === "prev" ? `${distance}px` : `${-distance}px`);
      holdEl.style.setProperty("--exit-opacity", "1");
    }

    if (targetEl) {
      // The pooled element becomes the wrapper image and takes the slot.
      targetEl.classList.remove("viewer-preload-image");
      targetEl.classList.add("viewer-image");
      attachImageHandlers(targetEl);
      wrap.replaceChild(targetEl, img);
      img = targetEl;
    }

    img.alt = item.name ?? "";
    natural = { width: 0, height: 0 };
    zoom = 1;
    panX = 0;
    panY = 0;
    render(); // hide the wrapper — the hold (if any) covers the stage
    applySwapState(img, pending);

    if (instant) {
      completeSwap(); // the prefetched copy is loaded — no wait
      return;
    }
    if (img.getAttribute("src") !== url) {
      img.src = url; // (re)start the load — the hold covers the stage meanwhile
    }
  }

  // Updates the slideshow flag (no UI of its own: the browsing footer has no
  // slideshow button — entering/exiting is driven by the keyboard shortcut, the
  // activity bar and the pill). The flag is still needed: it gates the animated
  // swap on an item change.
  function setSlideshow(on) {
    const next = Boolean(on);
    // Slideshow always shows images fitted — entering forces fit and a centered pan.
    if (next && !isSlideshow) {
      zoom = 1;
      panX = 0;
      panY = 0;
      render();
    }
    isSlideshow = next;
  }

  // Updates the transition mode used for the slideshow image swap. Unknown
  // values fall back to "simple".
  function setTransition(mode) {
    const m = typeof mode === "string" ? mode : "";
    transitionMode = TRANSITION_MODES.includes(m) ? m : "simple";
  }

  // Updates the transition duration in milliseconds. Unknown or negative
  // values fall back to the default (500 ms).
  function setTransitionDuration(ms) {
    const d = Number(ms);
    transitionDurationMs = Number.isFinite(d) && d >= 0 ? d : 500;
    img.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
  }

  function setTheme(nextTheme) {
    themeBtn.innerHTML = themeIcon(nextTheme);
    const label = themeButtonLabel(nextTheme);
    themeBtn.setAttribute("aria-label", label);
    themeBtn.setAttribute("title", label);
  }

  // Toggles the update-available red dot on the settings button (PT-5). The
  // dot is a CSS state class on the button — the SVG icon itself is never
  // modified (icon rules).
  function setUpdateBadge(on) {
    if (!settingsBtn) return;
    settingsBtn.classList.toggle("has-update", Boolean(on));
  }

  function reset() {
    return setZoom(1);
  }

  // Updates the fullscreen button (icon, label, pressed state) to reflect the
  // current fullscreen state.
  function setFullscreen(on) {
    const active = Boolean(on);
    fullscreenBtn.innerHTML = icon(active ? "exit-fullscreen" : "fullscreen");
    fullscreenBtn.setAttribute("aria-pressed", String(active));
    fullscreenBtn.setAttribute("aria-label", active ? "Exit fullscreen" : "Toggle fullscreen");
    fullscreenBtn.title = `${active ? "Exit fullscreen" : "Toggle fullscreen"} (F / ${mod}+F)`;
  }

  async function handleToggleFullscreen() {
    try {
      const next = await toggleFullscreen();
      setFullscreen(next);
      return next;
    } catch {
      // Not inside the Tauri webview — fullscreen is unavailable.
      return null;
    }
  }

  // Moves the image by (dx, dy) px relative to its current position — both
  // axis values come from the caller (fixed step sizes from settings). Pan is
  // clamped by render(), so the edge constraint always holds; inert while in
  // slideshow mode (images are fitted there). Returns the clamped pan.
  function panBy(dx, dy) {
    // PT-26: also frozen while a swap is replacing a displayed image.
    if (isSlideshow || swapPending() || !natural.width || !natural.height) return { x: panX, y: panY };
    const ddx = Number(dx);
    const ddy = Number(dy);
    panX += Number.isFinite(ddx) ? ddx : 0;
    panY += Number.isFinite(ddy) ? ddy : 0;
    render();
    return { x: panX, y: panY };
  }

  // Updates the zoom anchor mode ("mouse" | "center"); anything else falls back to the default.
  function setZoomAnchor(mode) {
    zoomAnchor = mode === "center" ? "center" : "mouse";
  }

  // Pointer tracking — the zoom anchor's position (clamped to the stage at use time).
  function trackPointer(e) {
    const rect = stage.getBoundingClientRect();
    pointer.x = e.clientX - (Number(rect?.left) || 0);
    pointer.y = e.clientY - (Number(rect?.top) || 0);
    pointer.inside = true;
  }
  function markPointerOutside() {
    pointer.inside = false;
  }

  // Drag-pan on the image (only while it can actually be panned).
  function onDragStart(e) {
    if (isSlideshow || swapPending() || !natural.width || !natural.height) return;
    if (e.pointerType === "mouse" && e.button !== 0) return; // left button only (mouse)
    if (!stage.classList.contains("can-pan")) return; // nothing to pan
    e.preventDefault();
    try { wrap.setPointerCapture(e.pointerId); } catch {} // best effort (jsdom / older engines)
    dragging = { startX: e.clientX, startY: e.clientY, panStartX: panX, panStartY: panY, moved: false };
    stage.classList.add("is-panning");
  }
  function onDragMove(e) {
    if (!dragging) return;
    const dx = e.clientX - dragging.startX;
    const dy = e.clientY - dragging.startY;
    if (Math.abs(dx) + Math.abs(dy) < 3 && !dragging.moved) return; // dead zone
    if (Math.abs(dx) + Math.abs(dy) >= 3) dragging.moved = true;
    panX = dragging.panStartX + dx;
    panY = dragging.panStartY + dy;
    render(); // clamped by the edge constraint inside render
  }
  function onDragEnd(e) {
    if (!dragging) return;
    const wasReal = dragging.moved;
    try { wrap.releasePointerCapture(e.pointerId); } catch {} // best effort
    dragging = null;
    stage.classList.remove("is-panning");
    // A real drag must not fall through to the dblclick reset below.
    if (wasReal) suppressNextDblClick = true;
  }

  root.addEventListener("pointermove", trackPointer);
  root.addEventListener("pointerleave", markPointerOutside);
  window.addEventListener("blur", markPointerOutside);
  wrap.addEventListener("pointerdown", onDragStart);
  wrap.addEventListener("pointermove", onDragMove);
  wrap.addEventListener("pointerup", onDragEnd);
  wrap.addEventListener("pointercancel", onDragEnd);
  wrap.addEventListener("lostpointercapture", onDragEnd);
  window.addEventListener("resize", render);

  prevBtn.addEventListener("click", () => onPrev && onPrev());
  nextBtn.addEventListener("click", () => onNext && onNext());
  zoomInBtn.addEventListener("click", () => setZoom(zoomIn(zoom, currentMaxZoom())));
  zoomOutBtn.addEventListener("click", () => setZoom(zoomOut(zoom, currentMaxZoom())));
  zoomPercent.addEventListener("click", () => toggleZoomLevel());
  fullscreenBtn.addEventListener("click", () => handleToggleFullscreen());
  homeBtn.addEventListener("click", () => onUnload && onUnload());
  settingsBtn.addEventListener("click", () => onSettings && onSettings());
  themeBtn.addEventListener("click", () => onToggleTheme && onToggleTheme());
  stage.addEventListener("dblclick", () => {
    if (suppressNextDblClick) { // a real drag must not trigger the reset
      suppressNextDblClick = false;
      return;
    }
    reset();
  });
  if (onWheel) {
    stage.addEventListener("wheel", onWheel, { passive: false });
  }
  function destroy() {
    window.removeEventListener("resize", render);
    window.removeEventListener("blur", markPointerOutside);
    root.removeEventListener("pointermove", trackPointer);
    root.removeEventListener("pointerleave", markPointerOutside);
    dragging = null;
    stage.classList.remove("is-panning");
    suppressNextDblClick = false;
    pending = null;
    pendingItem = null;
    revealPending = false;
    clearExitTimer();
    if (holdEl) {
      holdEl.remove();
      holdEl = null;
    }
    stopSpinner();
    for (const [path, entry] of pool) dropPoolEntry(path, entry);
    loadGeneration++; // invalidate any in-flight transitions/loads from a previous item
  }

  return {
    setItem,
    setSlideshow,
    setTransition,
    setTransitionDuration,
    setTheme,
    setUpdateBadge,
    reset,
    zoomIn: () => setZoom(zoomIn(zoom, currentMaxZoom())),
    zoomOut: () => setZoom(zoomOut(zoom, currentMaxZoom())),
    zoomFit: () => reset(),
    zoomOriginal: zoomToOriginal,
    toggleZoomLevel,
    toggleFullscreen: handleToggleFullscreen,
    getZoom: () => zoom,
    /**
     * True while a swap is in flight — either a load/resolve is pending, or
     * the load settled and the decode-gated reveal is still waiting (the
     * swap is not on screen yet; the hold still covers the stage). PT-26:
     * the held-key throttle (main.js, "load" mode) drops repeat events while
     * this is true, so navigation advances at the rate images load — repeats
     * must not slip through the decode window and supersede the reveal.
     */
    isBusy: () => pending !== null || revealPending,
    panBy,
    getPan: () => ({ x: panX, y: panY }),
    setZoomAnchor,
    destroy,
    getRoot: () => root.querySelector(".viewer"),
    getThumbnailsSlot: () => root.querySelector(".viewer-thumbnails"),
    getStage: () => stage,
  };
}
