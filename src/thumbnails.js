// Thumbnail strip: lazy, scrollable rendering of the thumbnails of the
// current image list.
//
// The strip is a horizontally scrollable track of thumbnail buttons. Only
// the visible window (plus a small margin) is rendered in the DOM, so the
// strip stays smooth with 1k+ images. Thumbnail URLs are resolved lazily via
// an injected `resolveThumbUrl` callback (typically `ensure_thumbnail` +
// `convertFileSrc`); the active thumbnail is highlighted in the highlight
// color and auto-scrolls into view.

export const THUMB_ITEM_WIDTH = 112;
export const THUMB_HEIGHT = 96;
export const RENDER_MARGIN = 3;

/**
 * Returns the index window that should be rendered for the current scroll
 * position. `start`/`end` are exclusive.
 */
export function visibleWindow({ scrollLeft, viewportWidth, itemWidth, total, margin = RENDER_MARGIN }) {
  const t = Number(total);
  if (!Number.isFinite(t) || t <= 0) return { start: 0, end: 0 };
  const w = Number(itemWidth) > 0 ? Number(itemWidth) : 1;
  const viewport = Number(viewportWidth) > 0 ? Number(viewportWidth) : 0;
  const left = Number(scrollLeft) > 0 ? Number(scrollLeft) : 0;
  const start = Math.max(0, Math.floor(left / w) - margin);
  const end = Math.min(t, Math.ceil((left + viewport) / w) + margin);
  return { start, end: Math.max(start, end) };
}

/**
 * Returns the scrollLeft that keeps `index` visible, preferring minimal
 * movement. Returns 0-safe values; never returns a negative scroll offset.
 */
export function scrollToIndex({ scrollLeft, viewportWidth, itemWidth, index }) {
  const w = Number(itemWidth) > 0 ? Number(itemWidth) : 1;
  const viewport = Number(viewportWidth) > 0 ? Number(viewportWidth) : 0;
  const left = Number(scrollLeft) > 0 ? Number(scrollLeft) : 0;
  const i = Math.trunc(Number(index));
  if (!Number.isFinite(i) || i < 0) return left;
  const itemStart = i * w;
  const itemEnd = itemStart + w;
  let next = left;
  if (itemStart < left) {
    next = itemStart;
  } else if (itemEnd > left + viewport) {
    next = itemEnd - viewport;
  }
  return Math.max(0, next);
}

/**
 * Creates the thumbnail strip inside `root`.
 *
 * Options:
 * - `resolveThumbUrl(item)`: async function returning a URL for the item's
 *   thumbnail (null when it cannot be resolved). Called lazily, one call per
 *   rendered item, with results cached per item index.
 * - `onSelect(index)`: called when a thumbnail is clicked.
 * - `itemWidth` / `height`: layout constants.
 *
 * The returned API:
 * - `setItems(items, index)`: replaces the list and re-renders.
 * - `setActive(index)`: updates the active thumbnail + auto-scrolls.
 * - `destroy()`: removes the strip and its listeners.
 */
export function createThumbnailStrip(root, {
  resolveThumbUrl,
  onSelect,
  itemWidth = THUMB_ITEM_WIDTH,
  height = THUMB_HEIGHT,
  onScroll,
} = {}) {
  if (!root) throw new Error("Missing thumbnails root element");

  root.innerHTML = `
    <div class="thumb-strip" tabindex="0" role="listbox" aria-label="Thumbnails">
      <div class="thumb-strip-track"></div>
    </div>
  `;

  const strip = root.querySelector(".thumb-strip");
  const track = root.querySelector(".thumb-strip-track");
  track.style.height = `${height}px`;

  let items = [];
  let index = 0;
  let rendered = new Map(); // index -> element
  let urlCache = new Map(); // index -> url
  let pending = new Map(); // index -> Promise<url>
  let destroyed = false;
  let renderScheduled = false;

  function layout() {
    track.style.width = `${items.length * itemWidth}px`;
  }

  function viewportWidth() {
    const w = strip.clientWidth;
    return Number.isFinite(w) && w > 0 ? w : strip.getBoundingClientRect().width || 0;
  }

  function renderWindow() {
    const win = visibleWindow({
      scrollLeft: strip.scrollLeft,
      viewportWidth: viewportWidth(),
      itemWidth,
      total: items.length,
    });

    for (const [i, el] of rendered) {
      if (i < win.start || i >= win.end) {
        el.remove();
        rendered.delete(i);
      }
    }

    for (let i = win.start; i < win.end; i++) {
      if (!rendered.has(i)) {
        const el = buildThumb(i);
        rendered.set(i, el);
        track.appendChild(el);
      }
    }

    updateActiveClasses();
  }

  function buildThumb(i) {
    const btn = document.createElement("button");
    btn.className = "thumb";
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.style.left = `${i * itemWidth}px`;
    btn.style.width = `${Math.max(itemWidth - 8, 24)}px`;
    btn.style.height = `${height}px`;
    btn.setAttribute("aria-label", items[i]?.name ?? `Image ${i + 1}`);
    btn.addEventListener("click", () => {
      if (onSelect) onSelect(i);
    });

    const img = document.createElement("img");
    img.className = "thumb-img";
    img.alt = "";
    img.draggable = false;
    img.loading = "lazy";
    btn.appendChild(img);

    loadUrl(i, img);
    return btn;
  }

  async function loadUrl(i, img) {
    if (!resolveThumbUrl || destroyed) return;
    if (urlCache.has(i)) {
      img.src = urlCache.get(i);
      return;
    }
    let pendingUrl = pending.get(i);
    if (!pendingUrl) {
      pendingUrl = Promise.resolve()
        .then(() => resolveThumbUrl(items[i]))
        .catch(() => null);
      pending.set(i, pendingUrl);
    }
    const url = await pendingUrl;
    pending.delete(i);
    if (destroyed) return;
    if (url) {
      urlCache.set(i, url);
      const el = rendered.get(i);
      if (el && el.contains(img)) img.src = url;
    }
  }

  /**
   * Coalesces scroll events into one render per frame: the window only
   * re-renders when the browser actually paints, so a fast fling through a
   * 1k+ item list does not churn the DOM on every scroll event.
   */
  function scheduleRender() {
    if (renderScheduled || destroyed) return;
    renderScheduled = true;
    const raf = typeof requestAnimationFrame === "function"
      ? requestAnimationFrame
      : (cb) => setTimeout(cb, 16);
    raf(() => {
      renderScheduled = false;
      if (!destroyed) renderWindow();
    });
  }

  function updateActiveClasses() {
    for (const [i, el] of rendered) {
      const active = i === index;
      el.classList.toggle("active", active);
      el.setAttribute("aria-selected", String(active));
    }
  }

  function scrollToActive() {
    const next = scrollToIndex({
      scrollLeft: strip.scrollLeft,
      viewportWidth: viewportWidth(),
      itemWidth,
      index,
    });
    if (next !== strip.scrollLeft) {
      strip.scrollLeft = next;
    }
  }

  strip.addEventListener("scroll", () => {
    scheduleRender();
    if (onScroll) onScroll(strip.scrollLeft);
  });

  // The strip is a horizontal banner — the wheel scrolls it left/right.
  function onWheel(event) {
    event.preventDefault();
    strip.scrollLeft += event.deltaY || event.deltaX;
  }
  strip.addEventListener("wheel", onWheel, { passive: false });

  window.addEventListener("resize", renderWindow);

  return {
    setItems(newItems, newIndex = 0) {
      items = Array.isArray(newItems) ? newItems.map((i) => ({ ...i })) : [];
      index = clampIndex(items.length, newIndex);
      urlCache.clear();
      pending.clear();
      for (const [, el] of rendered) el.remove();
      rendered.clear();
      layout();
      renderWindow();
    },
    setActive(i) {
      index = clampIndex(items.length, i);
      updateActiveClasses();
      scrollToActive();
    },
    destroy() {
      destroyed = true;
      strip.removeEventListener("wheel", onWheel);
      strip.remove();
      window.removeEventListener("resize", renderWindow);
    },
    getItems() {
      return items.slice();
    },
    getIndex() {
      return index;
    },
    getRenderedCount() {
      return rendered.size;
    },
  };
}

function clampIndex(len, index) {
  if (!Number.isFinite(len) || len <= 0) return 0;
  const n = Math.trunc(Number(index));
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(n, 0), len - 1);
}
