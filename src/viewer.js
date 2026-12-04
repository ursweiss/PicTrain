// Image viewer: loads the current image, fits it to the window, supports
// zoom (fit / in / out / reset) and toggles fullscreen.
//
// The DOM-heavy parts live in `createViewer`; the pure helpers (fitScale,
// clampZoom, zoomIn, zoomOut) are exported so they can be unit-tested
// without a webview. `createViewer` accepts a `toUrl` converter so tests can
// inject a fake; by default it uses Tauri's `convertFileSrc`.

import { convertFileSrc } from "@tauri-apps/api/core";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 10;
export const ZOOM_STEP = 1.25;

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

/** Toggles the current window between fullscreen and normal. */
export async function toggleFullscreen() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  await win.setFullscreen(!(await win.isFullscreen()));
}

/**
 * Builds the viewer UI inside `root` and returns an API for it.
 *
 * Options:
 * - `onPrev` / `onNext`: called when the on-screen arrow buttons are clicked.
 * - `onError`: called with the image path when the image fails to load.
 * - `toUrl`: converts a file path into a webview URL (default: convertFileSrc).
 */
export function createViewer(root, { onPrev, onNext, onToggleSlideshow, onError, onWheel, onSettings, toUrl } = {}) {
  if (!root) throw new Error("Missing viewer root element");

  const converter = toUrl ?? defaultToUrl;

  root.innerHTML = `
    <div class="viewer">
      <div class="viewer-stage">
        <img class="viewer-image" alt="" draggable="false" />
      </div>
      <div class="viewer-chrome-bottom">
        <div class="viewer-thumbnails"></div>
        <footer class="viewer-bar">
          <div class="viewer-meta">
            <span class="viewer-counter"></span>
            <span class="viewer-name"></span>
            <span class="viewer-slideshow-chip" hidden>&#9654; Slideshow</span>
          </div>
          <div class="viewer-controls">
            <button class="viewer-btn viewer-zoom-out" type="button" aria-label="Zoom out" title="Zoom out (Ctrl/Cmd+-)">&minus;</button>
            <button class="viewer-btn viewer-zoom-in" type="button" aria-label="Zoom in" title="Zoom in (Ctrl/Cmd++)">+</button>
            <button class="viewer-btn viewer-fit" type="button" aria-label="Fit to window" title="Fit to window (0)">Fit</button>
            <button class="viewer-btn viewer-slideshow" type="button" aria-label="Toggle slideshow" title="Toggle slideshow (Space)" aria-pressed="false">&#9654;</button>
            <button class="viewer-btn viewer-fullscreen" type="button" aria-label="Toggle fullscreen" title="Toggle fullscreen (Ctrl/Cmd+Shift+F)">&#x26F6;</button>
            <button class="viewer-btn viewer-settings" type="button" aria-label="Settings" title="Settings (Ctrl/Cmd+,)">&#9881;</button>
          </div>
        </footer>
      </div>
      <button class="viewer-arrow viewer-arrow-prev" type="button" aria-label="Previous image" title="Previous (ArrowLeft)">&#8249;</button>
      <button class="viewer-arrow viewer-arrow-next" type="button" aria-label="Next image" title="Next (ArrowRight)">&#8250;</button>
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
  const fitBtn = root.querySelector(".viewer-fit");
  const fullscreenBtn = root.querySelector(".viewer-fullscreen");
  const settingsBtn = root.querySelector(".viewer-settings");

  let zoom = 1;
  let natural = { width: 0, height: 0 };

  function applyZoom() {
    const rect = stage.getBoundingClientRect();
    if (zoom === 1 || !natural.width || !natural.height) {
      // Fit mode: CSS contain handles sizing.
      img.style.width = "";
      img.style.height = "";
      img.style.maxWidth = "";
      img.style.maxHeight = "";
      return;
    }
    const fit = fitScale(rect.width, rect.height, natural.width, natural.height);
    const scale = fit * zoom;
    img.style.maxWidth = "none";
    img.style.maxHeight = "none";
    img.style.width = `${Math.round(natural.width * scale)}px`;
    img.style.height = `${Math.round(natural.height * scale)}px`;
  }

  img.addEventListener("load", () => {
    natural = { width: img.naturalWidth, height: img.naturalHeight };
    applyZoom();
  });

  img.addEventListener("error", () => {
    natural = { width: 0, height: 0 };
    if (onError) onError(img.alt || "image");
  });

  function setZoom(z) {
    zoom = clampZoom(z);
    applyZoom();
    return zoom;
  }

  function setItem(item, { index = 0, total = 0 } = {}) {
    natural = { width: 0, height: 0 };
    zoom = 1;
    img.alt = item ? item.name ?? "" : "";
    if (item) {
      img.src = converter(item.path);
    } else {
      img.removeAttribute("src");
    }
    counter.textContent = total > 0 ? `${index + 1} / ${total}` : "";
    name.textContent = item ? item.name ?? "" : "";
    return item;
  }

  function setSlideshow(on) {
    const active = Boolean(on);
    slideshowBtn.setAttribute("aria-pressed", String(active));
    slideshowBtn.classList.toggle("active", active);
    slideshowChip.hidden = !active;
  }

  function reset() {
    return setZoom(1);
  }

  prevBtn.addEventListener("click", () => onPrev && onPrev());
  nextBtn.addEventListener("click", () => onNext && onNext());
  zoomInBtn.addEventListener("click", () => setZoom(zoomIn(zoom)));
  zoomOutBtn.addEventListener("click", () => setZoom(zoomOut(zoom)));
  fitBtn.addEventListener("click", () => reset());
  fullscreenBtn.addEventListener("click", () => toggleFullscreen());
  settingsBtn.addEventListener("click", () => onSettings && onSettings());
  slideshowBtn.addEventListener("click", () => onToggleSlideshow && onToggleSlideshow());
  stage.addEventListener("dblclick", () => reset());
  if (onWheel) {
    stage.addEventListener("wheel", onWheel, { passive: false });
  }
  window.addEventListener("resize", applyZoom);

  function destroy() {
    window.removeEventListener("resize", applyZoom);
  }

  return {
    setItem,
    setSlideshow,
    reset,
    zoomIn: () => setZoom(zoomIn(zoom)),
    zoomOut: () => setZoom(zoomOut(zoom)),
    zoomFit: () => reset(),
    toggleFullscreen,
    getZoom: () => zoom,
    destroy,
    getRoot: () => root.querySelector(".viewer"),
    getThumbnailsSlot: () => root.querySelector(".viewer-thumbnails"),
    getStage: () => stage,
  };
}
