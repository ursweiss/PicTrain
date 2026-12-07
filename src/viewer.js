// Image viewer: loads the current image, fits it to the window, supports
// zoom (fit / in / out / reset) and toggles fullscreen.
//
// The DOM-heavy parts live in `createViewer`; the pure helpers (fitScale,
// clampZoom, zoomIn, zoomOut) are exported so they can be unit-tested
// without a webview. `createViewer` accepts a `toUrl` converter so tests can
// inject a fake; by default it uses Tauri's `convertFileSrc`.

import { convertFileSrc } from "@tauri-apps/api/core";
import { themeIcon, themeButtonLabel } from "./settings.js";
import { icon } from "./icons.js";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 10;
export const ZOOM_STEP = 1.25;

// Tolerance (±) used to judge whether the image is at one of the two anchor
// zoom levels (fit / original). Rendered scale: ±1% of 100% counts as the
// original level; zoom within ±0.01 of 1 (the exact fit value) counts as fit.
const ZOOM_LEVEL_TOLERANCE = 0.01;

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

/** Clamps a zoom level into [MIN_ZOOM, MAX_ZOOM]. 1 means "fit". */
export function clampZoom(zoom) {
  const n = Number(zoom);
  if (!Number.isFinite(n)) return 1;
  return Math.min(Math.max(n, MIN_ZOOM), MAX_ZOOM);
}

/** Zooms in one step (1.25x), clamped. */
export function zoomIn(zoom) {
  return clampZoom(Number(zoom) * ZOOM_STEP);
}

/** Zooms out one step (1/1.25x), clamped. */
export function zoomOut(zoom) {
  return clampZoom(Number(zoom) / ZOOM_STEP);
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
 * - `resolveImageUrl`: optional async function `(item) => { url, width, height } | null`
 *   returning a downscaled preview for the item (or null when none applies).
 *   `url` is the preview's webview URL; `width`/`height` are the ORIGINAL
 *   image's natural size (the preview is downscaled, so the original
 *   dimensions cannot be read off the loaded preview). In fit mode the
 *   preview is used instead of the full-size image; zoomed-in mode always
 *   loads the full-size image.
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
 */
export function createViewer(root, { onPrev, onNext, onToggleSlideshow, onError, onWheel, onSettings, onUnload, toUrl, resolveImageUrl, onToggleTheme, theme = "system", fullscreen = false, transition = "simple", transitionDurationMs: initialTransitionDurationMs = 500 } = {}) {
  if (!root) throw new Error("Missing viewer root element");

  const converter = toUrl ?? defaultToUrl;

  root.innerHTML = `
    <div class="viewer">
      <div class="viewer-stage">
        <img class="viewer-image" alt="" draggable="false" />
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
            <span class="viewer-slideshow-chip" hidden>${icon("play")} Slideshow</span>
          </div>
          <div class="viewer-controls">
            <button class="viewer-btn viewer-zoom-out" type="button" aria-label="Zoom out" title="Zoom out (- / Ctrl/Cmd+-)">${icon("minus")}</button>
            <span class="viewer-zoom-percent" aria-label="Current zoom" title="Current zoom">—</span>
            <button class="viewer-btn viewer-zoom-in" type="button" aria-label="Zoom in" title="Zoom in (+ / Ctrl/Cmd+=)">${icon("plus")}</button>
            <button class="viewer-btn viewer-fit" type="button" aria-label="Fit to window" title="Fit to window (0)">Fit</button>
            <button class="viewer-btn viewer-slideshow" type="button" aria-label="Toggle slideshow" title="Toggle slideshow (S / Ctrl/Cmd+S / Space)" aria-pressed="false">${icon("play")}</button>
            <button class="viewer-btn viewer-fullscreen" type="button" aria-pressed="${fullscreen}" aria-label="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"}" title="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"} (F / Ctrl/Cmd+F)">${icon(fullscreen ? "exit-fullscreen" : "fullscreen")}</button>
            <button class="viewer-btn viewer-theme" type="button" aria-label="${themeButtonLabel(theme)}" title="${themeButtonLabel(theme)}">${themeIcon(theme)}</button>
            <button class="viewer-btn viewer-settings" type="button" aria-label="Settings" title="Settings (Ctrl/Cmd+,)">${icon("settings")}</button>
          </div>
        </footer>
      </div>
      <button class="viewer-arrow viewer-arrow-prev" type="button" aria-label="Previous image" title="Previous (ArrowLeft)">${icon("prev")}</button>
      <button class="viewer-arrow viewer-arrow-next" type="button" aria-label="Next image" title="Next (ArrowRight)">${icon("next")}</button>
    </div>
  `;

  const stage = root.querySelector(".viewer-stage");
  const img = root.querySelector(".viewer-image");
  const counter = root.querySelector(".viewer-counter");
  const name = root.querySelector(".viewer-name");
  const slideshowChip = root.querySelector(".viewer-slideshow-chip");
  const slideshowBtn = root.querySelector(".viewer-slideshow");
  const prevBtn = root.querySelector(".viewer-arrow-prev");
  const nextBtn = root.querySelector(".viewer-arrow-next");
  const zoomInBtn = root.querySelector(".viewer-zoom-in");
  const zoomOutBtn = root.querySelector(".viewer-zoom-out");
  const zoomPercent = root.querySelector(".viewer-zoom-percent");
  const fitBtn = root.querySelector(".viewer-fit");
  const fullscreenBtn = root.querySelector(".viewer-fullscreen");
  const settingsBtn = root.querySelector(".viewer-settings");
  const themeBtn = root.querySelector(".viewer-theme");
  const homeBtn = root.querySelector(".viewer-home");

  let zoom = 1;
  let natural = { width: 0, height: 0 };
  let isSlideshow = false;
  let transitionMode = typeof transition === "string" && transition.length > 0 ? transition : "simple";
  let transitionDurationMs =
    Number.isFinite(initialTransitionDurationMs) && initialTransitionDurationMs >= 0 ? initialTransitionDurationMs : 500;
  // Set while an animated swap is in flight; consumed by the img load handler.
  let pendingSwap = null;
  // The leaving image (a stacked clone of the old image) and its cleanup timer.
  let exitImg = null;
  let exitTimer = null;
  // The full-size URL of the current item and the (lazily resolved) preview
  // URL. `zoom === 1` means "fit": the preview is used when available.
  let currentItemPath = null;
  let currentFullUrl = null;
  let currentPreviewUrl = null;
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
   * Sets the <img> source for the current zoom mode and item.
   * Zoom > 1 (zoomed in) always uses the full-size image — that is the only
   * mode that needs the original detail. Zoom <= 1 (fit, or smaller than
   * fit) keeps the downscaled preview when one is available: rendering at
   * or below fit never needs more detail than the preview provides. The src
   * is only reassigned when it would actually change, so the browser never
   * re-loads the same URL.
   */
  function applyImageSource() {
    const target = zoom <= 1 && currentPreviewUrl ? currentPreviewUrl : currentFullUrl;
    if (!target) {
      img.removeAttribute("src");
      return;
    }
    if (img.getAttribute("src") !== target) {
      img.src = target;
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

  /** Shows the current zoom as a percentage (e.g. "62%"). */
  function updateZoomPercent() {
    const scale = currentScale();
    if (scale === null) {
      zoomPercent.textContent = "—";
      return;
    }
    zoomPercent.textContent = `${Math.round(scale * 100)}%`;
  }

  function applyZoom() {
    const rect = stage.getBoundingClientRect();
    if (zoom === 1 || !natural.width || !natural.height) {
      // Fit mode: CSS contain handles sizing.
      img.style.width = "";
      img.style.height = "";
      img.style.maxWidth = "";
      img.style.maxHeight = "";
      updateZoomPercent();
      return;
    }
    const fit = effectiveFitScale(rect.width, rect.height, natural.width, natural.height);
    const scale = fit * zoom;
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
    img.style.width = `${Math.round(natural.width * scale)}px`;
    img.style.height = `${Math.round(natural.height * scale)}px`;
    updateZoomPercent();
  }

  img.addEventListener("load", () => {
    // The loaded image only teaches the ORIGINAL size when it IS the full
    // image (small images, or zoomed-in mode). In fit mode the preview is
    // loaded — its natural size is the preview's, not the original's — so
    // the original dimensions from the preview resolution are kept.
    if (img.getAttribute("src") === currentFullUrl && currentFullUrl) {
      natural = { width: img.naturalWidth, height: img.naturalHeight };
    }
    applyZoom();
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
    if (onError) onError(img.alt || "image");
  });

  function setZoom(z) {
    zoom = clampZoom(z);
    // Zoomed-in mode needs the full-size image; fit mode prefers the preview.
    if (currentItemPath) applyImageSource();
    applyZoom();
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
    // triggered by an unrelated update): keep the zoom, the loaded image and
    // the preview — only the counter/name changed. Resetting zoom here would
    // snap the image back to fit every time the caller re-renders.
    if (!itemChanged) {
      return item;
    }

    natural = { width: 0, height: 0 };
    zoom = 1;
    currentItemPath = item ? item.path : null;
    currentFullUrl = item ? converter(item.path) : null;
    currentPreviewUrl = null;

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
        // Match the leaving image's layout (fit or zoomed).
        exit.style.width = img.style.width;
        exit.style.height = img.style.height;
        exit.style.maxWidth = img.style.maxWidth;
        exit.style.maxHeight = img.style.maxHeight;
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
        stage.insertBefore(exit, img);
        exitImg = exit;
      }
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

    // The previous item's zoomed size must not leak into the new item —
    // the exit clone (if any) already captured the leaving image's layout.
    img.style.width = "";
    img.style.height = "";
    img.style.maxWidth = "";
    img.style.maxHeight = "";
    updateZoomPercent();

    if (!item) {
      img.removeAttribute("src");
      return item;
    }
    if (!resolveImageUrl) {
      img.src = currentFullUrl;
      return item;
    }
    // Lazy preview: resolve the downscaled preview first; fall back to the
    // full-size image when the preview is unavailable. The src is only set
    // once the resolution settles, so a large image never decodes at full
    // size just to be immediately discarded.
    img.removeAttribute("src");
    Promise.resolve()
      .then(() => resolveImageUrl(item))
      .then((info) => {
        if (generation !== loadGeneration) return; // item changed meanwhile
        if (info && info.url) {
          currentPreviewUrl = info.url;
          // The original dimensions come from the backend (the preview is
          // downscaled, so the loaded preview cannot teach them).
          if (info.width > 0 && info.height > 0) {
            natural = { width: info.width, height: info.height };
          }
        } else {
          currentPreviewUrl = null;
        }
        applyImageSource();
        applyZoom();
      })
      .catch(() => {
        if (generation !== loadGeneration) return; // item changed meanwhile
        currentPreviewUrl = null;
        applyImageSource();
        applyZoom();
      });
    return item;
  }

  function setSlideshow(on) {
    const active = Boolean(on);
    isSlideshow = active;
    slideshowBtn.setAttribute("aria-pressed", String(active));
    slideshowBtn.classList.toggle("active", active);
    slideshowChip.hidden = !active;
  }

  // Updates the transition mode used for the slideshow image swap. Unknown
  // values fall back to "simple".
  function setTransition(mode) {
    const m = typeof mode === "string" ? mode : "";
    transitionMode = ["simple", "fade", "slide"].includes(m) ? m : "simple";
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

  prevBtn.addEventListener("click", () => onPrev && onPrev());
  nextBtn.addEventListener("click", () => onNext && onNext());
  zoomInBtn.addEventListener("click", () => setZoom(zoomIn(zoom)));
  zoomOutBtn.addEventListener("click", () => setZoom(zoomOut(zoom)));
  fitBtn.addEventListener("click", () => reset());
  fullscreenBtn.addEventListener("click", () => handleToggleFullscreen());
  homeBtn.addEventListener("click", () => onUnload && onUnload());
  settingsBtn.addEventListener("click", () => onSettings && onSettings());
  themeBtn.addEventListener("click", () => onToggleTheme && onToggleTheme());
  slideshowBtn.addEventListener("click", () => onToggleSlideshow && onToggleSlideshow());
  stage.addEventListener("dblclick", () => reset());
  if (onWheel) {
    stage.addEventListener("wheel", onWheel, { passive: false });
  }
  window.addEventListener("resize", applyZoom);

  function destroy() {
    window.removeEventListener("resize", applyZoom);
    pendingSwap = null;
    clearExitImg();
    loadGeneration++; // invalidate any pending async preview resolution
  }

  return {
    setItem,
    setSlideshow,
    setTransition,
    setTransitionDuration,
    setTheme,
    reset,
    zoomIn: () => setZoom(zoomIn(zoom)),
    zoomOut: () => setZoom(zoomOut(zoom)),
    zoomFit: () => reset(),
    zoomOriginal: zoomToOriginal,
    toggleZoomLevel,
    toggleFullscreen: handleToggleFullscreen,
    getZoom: () => zoom,
    destroy,
    getRoot: () => root.querySelector(".viewer"),
    getThumbnailsSlot: () => root.querySelector(".viewer-thumbnails"),
    getStage: () => stage,
  };
}
