// Image viewer: loads the current image, fits it to the window, supports
// zoom (fit / in / out / reset) and toggles fullscreen. When zoomed past fit,
// the image can be moved around: zoom anchors on the pointer (or stage center,
// configurable), drag to pan, and Ctrl/Shift+Arrow keys move it in small or
// large steps. Pan is always clamped so an image edge can never appear inside
// the window when the image is larger than it. Slideshow mode always shows
// images fitted — zoom and pan are inert there.
//
// The DOM-heavy parts live in `createViewer`; the pure helpers (fitScale,
// effectiveFitScale, maxRenderedScale, maxZoomFor, clampZoom, zoomIn,
// zoomOut, clampPan, anchoredPan) are exported so they can be unit-tested
// without a webview. `createViewer` accepts a `toUrl` converter so tests can
// inject a fake; by default it uses Tauri's `convertFileSrc`.

import { convertFileSrc } from "@tauri-apps/api/core";
import { themeIcon, themeButtonLabel } from "./settings.js";
import { icon } from "./icons.js";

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
 * - `fullscreen`: whether the window is currently in fullscreen (default
 *   false) — drives the fullscreen button's icon and label.
 * - `onUnload`: called when the home (unload) button is clicked.
 * - `transition`: the slideshow transition applied when the image changes in
 *   slideshow mode ("simple", "fade" or "slide" — anything else falls back to
 *   "simple"). Transitions only animate in slideshow mode; browsing
 *   navigation keeps the instant swap.
 * - `transitionDurationMs`: the transition duration in milliseconds (default
 *   500). The transition is excluded from the slideshow interval — the engine
 *   schedules the next slide `interval + duration` after the previous tick.
 * - `zoomAnchor`: "mouse" (default) or "center". Zoom anchors on the pointer
 *   when it is inside the window (falling back to stage center otherwise), or
 *   always on the stage center. Ignored while in slideshow mode — slideshow
 *   always shows images fitted, so zoom and pan are inert there.
 */
export function createViewer(root, { onPrev, onNext, onError, onWheel, onSettings, onUnload, toUrl, onToggleTheme, theme = "system", fullscreen = false, transition = "simple", transitionDurationMs: initialTransitionDurationMs = 500, zoomAnchor: initialZoomAnchor = "mouse" } = {}) {
  if (!root) throw new Error("Missing viewer root element");

  const converter = toUrl ?? defaultToUrl;

  root.innerHTML = `
    <div class="viewer">
      <div class="viewer-stage">
        <div class="viewer-image-wrap"><img class="viewer-image" alt="" draggable="false" /></div>
      </div>
      <div class="viewer-topbar">
        <button class="viewer-home" type="button" aria-label="Unload images" title="Unload images (Ctrl/Cmd+Backspace)">${icon("home")}</button>
      </div>
      <div class="viewer-chrome-bottom">
        <div class="viewer-thumbnails"></div>
        <footer class="viewer-bar">
          <div class="viewer-meta">
            <span class="viewer-counter"></span>
            <span class="viewer-name"></span>
          </div>
          <div class="viewer-zoom">
            <button class="viewer-btn viewer-zoom-out" type="button" aria-label="Zoom out" title="Zoom out (- / Ctrl/Cmd+-)">${icon("minus")}</button>
            <button class="viewer-btn viewer-zoom-percent" type="button" aria-label="Toggle fit / original zoom" title="Toggle fit / original zoom (.)">—</button>
            <button class="viewer-btn viewer-zoom-in" type="button" aria-label="Zoom in" title="Zoom in (+ / Ctrl/Cmd+=)">${icon("plus")}</button>
          </div>
          <div class="viewer-controls">
            <button class="viewer-btn viewer-theme" type="button" aria-label="${themeButtonLabel(theme)}" title="${themeButtonLabel(theme)}">${themeIcon(theme)}</button>
            <button class="viewer-btn viewer-settings" type="button" aria-label="Settings" title="Settings (Ctrl/Cmd+,)">${icon("settings")}</button>
            <button class="viewer-btn viewer-fullscreen" type="button" aria-pressed="${fullscreen}" aria-label="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"}" title="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"} (F / Ctrl/Cmd+F)">${icon(fullscreen ? "exit-fullscreen" : "fullscreen")}</button>
          </div>
        </footer>
      </div>
      <button class="viewer-arrow viewer-arrow-prev" type="button" aria-label="Previous image" title="Previous (ArrowLeft)">${icon("prev")}</button>
      <button class="viewer-arrow viewer-arrow-next" type="button" aria-label="Next image" title="Next (ArrowRight)">${icon("next")}</button>
    </div>
  `;

  const stage = root.querySelector(".viewer-stage");
  const wrap = root.querySelector(".viewer-image-wrap");
  const img = root.querySelector(".viewer-image");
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
  // The last rendered geometry of the current image (used for the exit clone).
  let lastRendered = null;

  let zoom = 1;
  let natural = { width: 0, height: 0 };
  let isSlideshow = false;
  let transitionMode = TRANSITION_MODES.includes(transition) ? transition : "simple";
  let transitionDurationMs =
    Number.isFinite(initialTransitionDurationMs) && initialTransitionDurationMs >= 0 ? initialTransitionDurationMs : 500;
  // Set while an animated swap is in flight; consumed by the img load handler.
  let pendingSwap = null;
  // The leaving image (a stacked clone of the old image) and its cleanup timer.
  let exitImg = null;
  let exitTimer = null;
  // The full-size URL of the current item (always — there is no preview pipeline).
  let currentItemPath = null;
  let currentFullUrl = null;
  let loadGeneration = 0;

  function clearExitImg() {
    if (exitTimer !== null) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
    if (exitImg) {
      exitImg.remove();
      exitImg = null;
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

  img.addEventListener("load", () => {
    // The loaded image always teaches its original size (it is the full-size
    // source — there is no downscaled preview anymore).
    if (img.getAttribute("src") === currentFullUrl && currentFullUrl) {
      natural = { width: img.naturalWidth, height: img.naturalHeight };
    }
    render();
    if (pendingSwap && pendingSwap.generation === loadGeneration) {
      pendingSwap = null;
      // The new image is ready — reveal it (the base transition runs from
      // the snapped entry state) and let the leaving image fade/slide out.
      void img.offsetWidth; // force a reflow so the snap is applied first
      img.classList.remove("is-entering");
      if (exitImg) exitImg.classList.add("is-leaving");
      // Remove the leaving image once the animation has run.
      exitTimer = setTimeout(() => {
        if (exitImg) {
          exitImg.remove();
          exitImg = null;
        }
        exitTimer = null;
      }, transitionDurationMs + 50);
    }
  });

  img.addEventListener("error", () => {
    natural = { width: 0, height: 0 };
    // The new image failed — drop the leaving image and reveal the main img.
    pendingSwap = null;
    clearExitImg();
    img.classList.remove("is-entering");
    render(); // natural size is gone — hide the wrapper until a new image loads
    if (onError) onError(img.alt || "image");
  });

  // Surfaces a failed full-size load (an async `toUrl` resolution returned
  // null or rejected — PT-23) exactly like an img error event would, and
  // clears any pending swap so a slideshow transition cannot hang.
  function failFullUrlLoad() {
    currentFullUrl = null;
    natural = { width: 0, height: 0 };
    pendingSwap = null;
    clearExitImg();
    img.classList.remove("is-entering");
    render(); // natural size is gone — hide the wrapper until a new image loads
    if (onError) onError(img.alt || "image");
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
    const imgWidth = img.clientWidth || 0;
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

    // Capture the leaving image's rendered geometry before the reset (the exit
    // clone is positioned from it — in fit mode this is simply the contain size).
    const prevGeometry = lastRendered ? { ...lastRendered } : null;
    natural = { width: 0, height: 0 };
    zoom = 1;
    panX = 0;
    panY = 0;
    currentItemPath = item ? item.path : null;
    currentFullUrl = null; // (re)set below — sync immediately, async on resolution

    const generation = ++loadGeneration;
    // Animate the swap only when the item actually changed, we are in
    // slideshow mode, the transition is animated ("fade" / "slide") and the
    // duration is positive. The leaving image (a stacked clone of the old
    // image) fades/slides out while the new image fades/slides in on load.
    const animate =
      itemChanged &&
      Boolean(item) &&
      isSlideshow &&
      (transitionMode === "fade" || transitionMode === "slide") &&
      transitionDurationMs > 0;
    if (animate) {
      const exitSrc = img.getAttribute("src");
      clearExitImg();
      if (exitSrc) {
        const exit = document.createElement("img");
        exit.className = "viewer-image-exit";
        exit.alt = "";
        exit.draggable = false;
        exit.src = exitSrc;
        // Match the leaving image's layout (the wrapper carries position+size —
        // copy it so the clone sits exactly where the old image was).
        if (prevGeometry) {
          exit.style.left = `${prevGeometry.left}px`;
          exit.style.top = `${prevGeometry.top}px`;
          exit.style.width = `${prevGeometry.width}px`;
          exit.style.height = `${prevGeometry.height}px`;
        }
        exit.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
        // The leaving image travels the same distance as the new one:
        // it slides out to the edge (next → left) and the new one slides in
        // from the opposite edge, pushing it off.
        if (transitionMode === "slide") {
          const distance = slideDistance();
          exit.style.setProperty("--slide-exit", direction === "prev" ? `${distance}px` : `${-distance}px`);
          // The slide is a pure translation — no fade.
          exit.style.setProperty("--exit-opacity", "1");
        }
        stage.insertBefore(exit, wrap);
        exitImg = exit;
      }
      // The entry state is re-derived on every swap — clear any slide
      // properties left over from a previous slide swap first. Otherwise a
      // slide → fade switch would keep the stale --slide-enter/--enter-opacity
      // values on the img and the new image would still slide in at full
      // opacity instead of fading in (PT-8).
      img.style.removeProperty("--slide-enter");
      img.style.removeProperty("--enter-opacity");
      img.style.setProperty("--transition-duration", `${transitionDurationMs / 1000}s`);
      img.classList.add("is-entering");
      if (transitionMode === "slide") {
        // The new image enters from the edge — it starts just outside the
        // stage (next → right, prev → left) and slides to its resting spot.
        const distance = slideDistance();
        img.style.setProperty("--slide-enter", direction === "prev" ? `${-distance}px` : `${distance}px`);
        // The slide is a pure translation — no fade.
        img.style.setProperty("--enter-opacity", "1");
      }
      pendingSwap = { generation };
    } else {
      clearExitImg();
      pendingSwap = null;
      img.classList.remove("is-entering");
      img.style.removeProperty("--slide-enter");
      img.style.removeProperty("--enter-opacity");
      img.style.removeProperty("--transition-duration");
    }

    // The previous item's geometry must not leak into the new item —
    // the exit clone (if any) already captured the leaving image's layout.
    render(); // natural size is reset — hide the wrapper until the new image loads

    if (!item) {
      img.removeAttribute("src");
      return item;
    }
    // Always load the full-size image (no backend preview pipeline). A sync
    // converter sets the src immediately; an async one (the HEIC transcode
    // resolver, PT-23) resolves in the background — guarded by the generation
    // so a slow resolution of an older item can never clobber the current
    // one. A null/rejected resolution surfaces through onError.
    img.removeAttribute("src"); // cancel any in-flight load of the previous item
    const resolved = converter(item.path);
    if (resolved && typeof resolved.then === "function") {
      resolved.then(
        (url) => {
          if (generation !== loadGeneration) return; // a newer item took over
          if (!url) {
            failFullUrlLoad();
            return;
          }
          currentFullUrl = url;
          img.src = url;
        },
        () => {
          if (generation === loadGeneration) failFullUrlLoad();
        },
      );
    } else if (resolved) {
      currentFullUrl = resolved;
      img.src = resolved;
    } else {
      failFullUrlLoad();
    }
    return item;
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
    fullscreenBtn.title = `${active ? "Exit fullscreen" : "Toggle fullscreen"} (F / Ctrl/Cmd+F)`;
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
    if (isSlideshow || !natural.width || !natural.height) return { x: panX, y: panY };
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
    if (isSlideshow || !natural.width || !natural.height) return;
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
    pendingSwap = null;
    clearExitImg();
    loadGeneration++; // invalidate any in-flight transitions/loads from a previous item
  }

  return {
    setItem,
    setSlideshow,
    setTransition,
    setTransitionDuration,
    setTheme,
    reset,
    zoomIn: () => setZoom(zoomIn(zoom, currentMaxZoom())),
    zoomOut: () => setZoom(zoomOut(zoom, currentMaxZoom())),
    zoomFit: () => reset(),
    zoomOriginal: zoomToOriginal,
    toggleZoomLevel,
    toggleFullscreen: handleToggleFullscreen,
    getZoom: () => zoom,
    panBy,
    getPan: () => ({ x: panX, y: panY }),
    setZoomAnchor,
    destroy,
    getRoot: () => root.querySelector(".viewer"),
    getThumbnailsSlot: () => root.querySelector(".viewer-thumbnails"),
    getStage: () => stage,
  };
}
