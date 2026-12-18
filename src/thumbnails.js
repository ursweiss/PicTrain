// Thumbnail strip: lazy, scrollable rendering of the thumbnails of the
// current image list.
//
// The strip is a horizontally scrollable track of thumbnail buttons. Only
// the visible window (plus a small margin) is rendered in the DOM, so the
// strip stays smooth with 1k+ images. Cached thumbs are painted immediately
// (a DOM rebuild after a scroll is instant — no request, no wait); cold
// thumbs are resolved lazily via an injected `resolveThumbUrl` callback
// (typically `ensure_thumbnail` + `convertFileSrc`) — but only after the strip
// settles: requests are debounced (~400 ms) so a fast fling or window resize
// never fires one per frame, and only the currently rendered items are requested
// first (viewport-visible — margin/near items after), each request carrying an
// epoch so stale jobs are dropped at the worker. The epoch is session-wide
// (`sessionEpoch`): a new strip continues the counter instead of restarting at
// 1 — a restarted epoch would sit below the backend's watermark and every
// first request would be dropped as stale (PT-13). Once that batch resolves, a
// persistent fill chain keeps filling everything cold beyond the window: bounded chunks
// (FILL_CHUNK), nearest to the current view first, re-fired as each chunk resolves until
// nothing is missing — so scrolling into an unrendered stretch lands on cached thumbs,
// and the worker pool keeps working until every image in the list is rendered (or fails
// permanently). Window changes never abort the chain: stale in-flight fill jobs are dropped
// cheaply at the backend (error replies, no decode) and re-requested fresh in a later pass. The
// active thumbnail is highlighted in the highlight color and kept centered in the strip
// (clamped at the first/last image; re-centered on window resize — PT-18).

export const THUMB_ITEM_WIDTH = 112;
export const THUMB_HEIGHT = 96;
export const RENDER_MARGIN = 3;
// Time after which pending ensure requests are fired once the strip settles.
// Matches Gwenview's single-shot deferred generation (~500 ms): during a
// scroll fling or resize nothing is requested, so stale positions never do work.
export const REQUEST_DEBOUNCE_MS = 400;
// Max items requested per fill pass (bounded in-flight work). A pass fires up
// to this many cold items — nearest to the current view first — then waits for
// them before requesting the next pass, so the frontend never queues more than
// one bounded chunk at a time. The backend worker pool is still the bottleneck;
// this only bounds how much work the frontend can have in flight.
export const FILL_CHUNK = 24;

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
 * Returns the scrollLeft that centers `index` in the viewport (PT-18), clamped
 * to the track ends: the first image sits at the very left, the last at the
 * very right, and `max` is exactly the position where the visual content's end
 * meets the viewport's end — so no whitespace is ever exposed while the list
 * overflows the strip, and both ends show the same padding gap. `endGap` is the
 * trailing gap between the last thumb's edge and the track's end (the strip's
 * slot gap) — the visual content ends `endGap` px before the track does, so the
 * clamp must subtract it or the right gap comes out one slot-gap wider than
 * the left. `viewportWidth` must be the scrollable CONTENT width (padding
 * excluded — see contentWidth()). Centering is an absolute target: the current
 * scroll position does not influence the result. Returns 0-safe values; never
 * returns a negative scroll offset.
 */
export function scrollToIndex({ viewportWidth, itemWidth, index, total, endGap = 0 }) {
  const w = Number(itemWidth) > 0 ? Number(itemWidth) : 1;
  const viewport = Number(viewportWidth) > 0 ? Number(viewportWidth) : 0;
  const gap = Number(endGap) > 0 ? Number(endGap) : 0;
  const t = Number(total);
  const i = Math.trunc(Number(index));
  if (!Number.isFinite(t) || t <= 0 || !Number.isFinite(i) || i < 0) return 0;
  const centered = i * w + w / 2 - viewport / 2; // item center minus half a viewport
  const max = Math.max(0, t * w - gap - viewport); // visual content end minus viewport — never exposes whitespace
  return Math.min(Math.max(centered, 0), max);
}

// Session-wide monotonic epoch — shared by EVERY strip instance, never reset
// in production. The backend's staleness watermark is process-wide and only
// ever increases (`fetch_max`): any job whose epoch is below it is dropped at
// pop time. A NEW strip must therefore CONTINUE the epoch from the last one
// instead of restarting at 1 — a restarted epoch sits below the watermark, its
// first requests are dropped as stale, and the items are marked permanently
// failed, so their thumbnails never load (PT-13: dropping a single image after
// browsing a folder left the thumbnail bar empty). Epoch 0 carries no freshness
// information and is never used for a request.
let sessionEpoch = 0;

/**
 * Test-only: resets the session-wide epoch counter so each test starts from a
 * deterministic state. Not used by the app — the counter is intentionally
 * never reset in production (see `sessionEpoch`).
 */
export function __resetSessionEpoch() {
  sessionEpoch = 0;
}

// Cap on cached URLs kept in the strip (index -> url). Disk-mode entries are
// short paths, neverCache entries are data URIs — either way a bounded cache is
// what keeps the strip's memory flat over long sessions. Evicting an entry only
// costs a re-request (a disk/LRU hit — no decode), never a visible change.
const URL_CACHE_CAP = 1024;

/** Inserts into the bounded URL cache, evicting the oldest quarter when full. */
function setCachedUrl(urlCache, i, url) {
  if (!urlCache.has(i) && urlCache.size >= URL_CACHE_CAP) {
    let toRemove = Math.ceil(URL_CACHE_CAP / 4);
    for (const key of urlCache.keys()) {
      if (toRemove <= 0) break;
      urlCache.delete(key); // oldest insertion first — re-requests are cheap
      toRemove -= 1;
    }
  }
  urlCache.set(i, url); // re-insert so recently used entries stay at the back
}

/**
 * Creates the thumbnail strip inside `root`.
 *
 * Options:
 * - `resolveThumbUrl(item)`: async function returning a URL for the item's
 *   thumbnail (null when it cannot be resolved). Called lazily, one call per
 *   rendered item and (via the fill pass) cold items beyond the window — results cached per item index.
 * - `onSelect(index)`: called when a thumbnail is clicked.
 * - `itemWidth` / `height`: layout constants.
 *
 * The returned API:
 * - `setItems(items, index)`: replaces the list and re-renders.
 * - `setActive(index)`: updates the active thumbnail + centers it in the strip
 *   (clamped at the track ends — PT-18).
 * - `destroy()`: removes the strip and its listeners.
 */
export function createThumbnailStrip(root, {
  resolveThumbUrl,
  onSelect,
  itemWidth = THUMB_ITEM_WIDTH,
  height = THUMB_HEIGHT,
  onScroll,
  requestDebounceMs = REQUEST_DEBOUNCE_MS,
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

  const debounceMs = Number.isFinite(requestDebounceMs) && requestDebounceMs >= 0 ? requestDebounceMs : REQUEST_DEBOUNCE_MS;
  let items = [];
  let index = 0;
  let rendered = new Map(); // index -> element
  let urlCache = new Map(); // index -> url (bounded — see setCachedUrl)
  // index -> { promise, epoch } — creation epoch travels with the request.
  // A stale entry (superseded by a newer view) is abandoned and replaced: visible items
  // must always get a fresh job, otherwise they can be dropped by the worker as stale
  // and never re-requested (blank thumbs on demand).
  let pending = new Map();
  // Indexes that failed to resolve in this session — skipped by every batch and
  // fill pass so a corrupt/unreadable image is never re-requested forever.
  let failed = new Set();
  let destroyed = false;
  let renderScheduled = false;
  // Monotonic epoch, bumped on every window change. Requests carry the current
  // epoch; the backend drops stale jobs (older epochs) at pop time — that is
  // what keeps a fast fling's stale requests from consuming the worker pool.
  // This strip CONTINUES the session-wide counter (see `sessionEpoch`) — it
  // never restarts at 0, or its first requests would sit below the backend's
  // watermark and be dropped as stale (PT-13).
  let epoch = sessionEpoch;
  // Single-shot timer for deferred ensure requests (see scheduleRequests).
  let requestTimer = null;

  function layout() {
    track.style.width = `${items.length * itemWidth}px`;
  }

  // The button is narrower than its slot — the leftover is the gap between
  // thumbs, and after the LAST thumb it is the gap between the visual content
  // and the track's end (the end clamp subtracts it — see scrollToIndex).
  function buttonWidth() {
    return Math.max(itemWidth - 8, 24);
  }

  function viewportWidth() {
    const w = strip.clientWidth;
    return Number.isFinite(w) && w > 0 ? w : strip.getBoundingClientRect().width || 0;
  }

  /**
   * The scrollable content width — clientWidth minus the strip's horizontal
   * padding. Scroll TARGETS (PT-18) must be computed against the content box:
   * clientWidth includes the padding, and a target that ignores it lands the
   * last thumb's highlight ring past the strip's clip edge — and never shows
   * the trailing padding space the first thumb gets at scrollLeft 0. Render
   * windows keep using viewportWidth() (a slightly oversized window is
   * harmless — RENDER_MARGIN covers it).
   */
  function contentWidth() {
    const base = viewportWidth();
    if (base <= 0) return 0;
    let padX = 0;
    if (typeof getComputedStyle === "function") {
      const cs = getComputedStyle(strip);
      for (const value of [cs?.paddingLeft, cs?.paddingRight]) {
        const n = parseFloat(value);
        if (Number.isFinite(n) && n > 0) padX += n;
      }
    }
    return Math.max(0, base - padX);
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
    epoch += 1; // invalidate any requests fired from a previous window state
    if (epoch > sessionEpoch) sessionEpoch = epoch; // keep the session counter current (PT-13)
    scheduleRequests();
  }

  function buildThumb(i) {
    const btn = document.createElement("button");
    btn.className = "thumb";
    btn.type = "button";
    btn.setAttribute("role", "option");
    btn.style.left = `${i * itemWidth}px`;
    btn.style.width = `${buttonWidth()}px`;
    btn.style.height = `${height}px`;
    btn.setAttribute("aria-label", items[i]?.name ?? `Image ${i + 1}`);
    btn.addEventListener("click", (event) => {
      if (onSelect) onSelect(i);
      // A mouse click must not leave the button focused — the global
      // :focus-visible outline then reads like a stale selection highlight
      // next to the real (active) one. Keyboard activation (detail === 0)
      // keeps focus for accessibility.
      if (event && event.detail > 0 && document.activeElement === btn) btn.blur();
    });

    const img = document.createElement("img");
    img.className = "thumb-img";
    img.alt = "";
    img.draggable = false;
    img.loading = "lazy";
    btn.appendChild(img);

    // A cached thumb is instant — paint it immediately, never re-requested.
    const cached = urlCache.get(i);
    if (cached !== undefined) img.src = cached;
    // No ensure request here — requests are fired from scheduleRequests() after the strip settles.
    return btn;
  }

  function setImgSrc(el, url) {
    const img = el ? el.querySelector("img") : null;
    if (img && img.getAttribute("src") !== url) img.src = url;
  }

  /** True when `i` needs a fresh job for the current view: not cached, not
   *  permanently failed, and either never requested or stale-in-flight. A
   *  FRESH in-flight entry (current epoch) is skipped — the existing job
   *  handles it. */
  function isCold(i) {
    if (failed.has(i)) return false; // permanently failed this session — never re-request
    if (urlCache.has(i)) return false; // generated — a stale in-flight job is harmless
    const entry = pending.get(i);
    if (entry && entry.epoch === epoch) return false; // fresh in flight — handled
    return true; // never requested or stale-in-flight — needs a current job
  }

  /** Returns the promise to await for `i` — reusing a fresh in-flight entry,
   *  or firing a NEW request for the current epoch (replacing any stale one).
   *  The old promise still resolves in the background (same item — its URL is
   *  cached and painted when it lands). */
  function requestFor(i, item) {
    const entry = pending.get(i);
    if (entry && entry.epoch === epoch) return { promise: entry.promise, epoch: entry.epoch };
    const requestEpoch = epoch; // the job enqueued carries this epoch — stale jobs drop at the worker
    const promise = Promise.resolve()
      .then(() => resolveThumbUrl(item, requestEpoch))
      .catch(() => null);
    pending.set(i, { promise, epoch: requestEpoch }); // replace — the stale entry is abandoned
    return { promise, epoch: requestEpoch };
  }

  async function loadUrl(i) {
    if (!resolveThumbUrl || destroyed) return;
    const item = items[i]; // captured — setItems replaces the array, so stale completions are discarded
    const { promise, epoch: requestEpoch } = requestFor(i, item);
    const url = await promise;
    // Delete the pending entry only if this is still the current one — a newer request
    // (a fresh epoch) may have replaced it while we were awaiting.
    if (pending.get(i)?.promise === promise) pending.delete(i);
    if (destroyed) return;
    // Discard completions for stale items — the list was replaced while in flight.
    if (items[i] !== item) return;
    if (url) {
      setCachedUrl(urlCache, i, url);
      // Paint the CURRENT element (it may differ from the one that triggered it).
      const el = rendered.get(i);
      if (el) setImgSrc(el, url);
    } else if (epoch === requestEpoch) {
      // A genuine failure for the CURRENT view — never re-request this index.
      failed.add(i);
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

  /** Cancels a pending settle — called synchronously on scroll/resize. */
  function cancelRequestTimer() {
    if (requestTimer !== null) {
      clearTimeout(requestTimer);
      requestTimer = null;
    }
  }

  /**
   * Defers the ensure requests until the strip settles: rendering arms a single-shot
   * timer (re-armed on every render — scroll, resize); the requests fire only when
   * rendering has stopped — mirroring Gwenview's removePendingItems + single-shot
   * timer. The listener cancels the pending timer synchronously, so a settle can
   * never fire for stale window state.
   * Only the currently rendered (visible+near) items are ever requested first, so a
   * fast fling never queues work for positions the user has already left. Once that
   * batch fully resolves, a persistent fill chain keeps filling the rest of the
   * list (see ensureFill) — every cold item, nearest to the current view first.
   */
  function scheduleRequests() {
    if (destroyed) return;
    if (requestTimer !== null) clearTimeout(requestTimer);
    requestTimer = setTimeout(() => {
      requestTimer = null;
      if (destroyed) return;
      // Fire requests for the non-cached rendered items, viewport-visible first
      // (ascending) — the thumbs you can actually see get generated first; margin/
      // near items follow. Items already in flight are skipped (their promise paints the
      // current element when they resolve). Cached or failed items are skipped too —
      // their src is painted at build time. Every non-cached item is tracked so the
      // fill pass below waits for the whole batch to resolve.
      const viewport = strip.clientWidth; // 0 in jsdom — treat everything rendered as visible
      const left = strip.scrollLeft;
      const bandStart = viewport > 0 ? Math.floor(left / itemWidth) : -Infinity;
      const bandEnd = viewport > 0 ? Math.ceil((left + viewport) / itemWidth) : Infinity;
      const visible = [];
      const margin = [];
      for (const [i] of rendered) {
        if (!isCold(i)) continue; // cached / fresh-in-flight / failed — skip
        (i >= bandStart && i < bandEnd ? visible : margin).push(i);
      }
      const batch = [...visible, ...margin]; // visible first, ascending within each side
      const jobs = batch.map((i) => loadUrl(i).catch(() => {}));
      // After the visible batch resolves, spend idle time filling in everything cold —
      // nearest to the current view first, continuing until nothing is missing. This is
      // deliberately NOT gated on the window being unchanged: arrow-key navigation must
      // not stop filling, so each pass re-derives its chunk from fresh state and the
      // backend drops stale in-flight jobs cheaply (error replies, no decode).
      Promise.allSettled(jobs).then(() => startFillFromSettle());
    }, debounceMs);
  }

  /**
   * The nearest cold items beyond the rendered window, ordered by distance from it.
   * Items inside the window (visible batch owns them), already cached, in flight or
   * permanently failed are excluded. Bounded — returns at most FILL_CHUNK items so
   * the frontend never has more than one bounded chunk in flight.
   */
  function computeFillChunk() {
    const total = items.length;
    if (total === 0) return [];
    const win = visibleWindow({
      scrollLeft: strip.scrollLeft,
      viewportWidth: viewportWidth(),
      itemWidth,
      total,
    });
    // A window fully beyond the list (an invalid scroll position — browsers clamp, but
    // do not rely on that) has nothing to fill around.
    if (win.start >= total || win.end <= 0) return [];
    const start = Math.max(0, win.start);
    const end = Math.min(total, win.end);
    const cold = [];
    for (let i = 0; i < total; i++) {
      if (i >= start && i < end) continue; // inside the rendered window — visible batch owns it
      if (!isCold(i)) continue; // cached / fresh-in-flight / failed — skip
      const distance = i < start ? start - i : i - end + 1; // nearest edge first
      cold.push([distance, i]);
    }
    cold.sort((a, b) => a[0] - b[0] || a[1] - b[1]); // nearest first, ties ascending
    return cold.slice(0, FILL_CHUNK).map((c) => c[1]);
  }

  /**
   * Continuously fills the rest of the list — every cold item, nearest to the
   * current view first. Each pass fires at most FILL_CHUNK requests and waits for
   * them; the next pass fires as soon as that one resolves, until nothing cold is
   * left (the strip idles). The loop never aborts on window changes: stale in-flight
   * jobs are dropped at the backend (cheap error replies, no decode — items they were
   * for remain cold and are re-requested fresh by a later pass), so each pass simply
   * recomputes its chunk from fresh state and keeps going. A single persistent chain
   * is kept in flight — re-entrant settles are no-ops while it runs.
   */
  let fillRunning = false;

  function ensureFill() {
    if (destroyed || fillRunning) return; // already filling — it owns the rest
    fillRunning = true;
    (async () => {
      for (;;) {
        if (destroyed || items.length === 0) return; // strip gone or list empty — idle forever
        const chunk = computeFillChunk(); // fresh window state, nearest-first
        if (chunk.length === 0) return; // nothing cold left beyond the window — strip idles
        await Promise.allSettled(chunk.map((i) => loadUrl(i).catch(() => {})));
        if (destroyed) return; // strip torn down mid-chunk — stop
      }
    })().catch(() => {}).finally(() => { fillRunning = false; });
  }

  /** Starts the fill after the visible batch has resolved — or immediately when the
   *  batch was empty. Never gated on the window being unchanged. */
  function startFillFromSettle() {
    if (destroyed || items.length === 0) return; // nothing to fill
    ensureFill(); // persistent chain — runs until nothing cold remains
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
      viewportWidth: contentWidth(),
      itemWidth,
      index,
      total: items.length,
      endGap: itemWidth - buttonWidth(),
    });
    if (next !== strip.scrollLeft) {
      strip.scrollLeft = next;
    }
  }

  strip.addEventListener("scroll", () => {
    scheduleRender();
    // A scroll means the strip is not settled — cancel any pending settle
    // synchronously. renderWindow re-arms the timer when it runs (rAF), so a
    // settle can never fire for stale window state.
    cancelRequestTimer();
    if (onScroll) onScroll(strip.scrollLeft);
  });

  // The strip is a horizontal banner — the wheel scrolls it left/right.
  function onWheel(event) {
    event.preventDefault();
    strip.scrollLeft += event.deltaY || event.deltaX;
  }
  strip.addEventListener("wheel", onWheel, { passive: false });

  // Resize handler: cancel any pending settle synchronously — rendering stays
  // rAF-coalesced. renderWindow re-arms the timer when it runs (rAF). The active
  // thumbnail is re-centered for the new viewport width (PT-18).
  function onResize() {
    cancelRequestTimer();
    scheduleRender();
    scrollToActive();
  }
  window.addEventListener("resize", onResize);

  return {
    setItems(newItems, newIndex = 0) {
      items = Array.isArray(newItems) ? newItems.map((i) => ({ ...i })) : [];
      index = clampIndex(items.length, newIndex);
      urlCache.clear();
      pending.clear();
      failed.clear();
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
      if (requestTimer !== null) {
        clearTimeout(requestTimer);
        requestTimer = null;
      }
      strip.removeEventListener("wheel", onWheel);
      strip.remove();
      window.removeEventListener("resize", onResize);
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
