// App state for the image viewer: the current list, the current index and
// the slideshow toggle. Everything in this module is pure and unit-tested;
// it knows nothing about the DOM or Tauri.

/**
 * Creates a fresh state for `items` (an array of `{ path, name }`).
 * The index is clamped into range and the slideshow is off.
 */
export function createState(items = []) {
  const list = Array.isArray(items) ? items.map((item) => ({ ...item })) : [];
  return {
    items: list,
    index: clampIndex(list.length, 0),
    slideshow: false,
  };
}

/**
 * Creates a state for a brand-new list (used when the list is replaced).
 * Always starts at the first image with the slideshow off.
 */
export function setList(items, index = 0) {
  const list = Array.isArray(items) ? items.map((item) => ({ ...item })) : [];
  return {
    items: list,
    index: clampIndex(list.length, index),
    slideshow: false,
  };
}

/**
 * Clamps `index` into `[0, len - 1]`. Empty lists yield 0.
 * Non-finite or non-integer values are treated as 0.
 */
export function clampIndex(len, index) {
  if (!Number.isFinite(len) || len <= 0) return 0;
  const n = Math.trunc(Number(index));
  if (!Number.isFinite(n)) return 0;
  return Math.min(Math.max(n, 0), len - 1);
}

/**
 * Returns the index of the next image, wrapping from the last to the first.
 * `index` is clamped into range first.
 */
export function nextIndex(len, index) {
  if (!Number.isFinite(len) || len <= 0) return 0;
  return (clampIndex(len, index) + 1) % len;
}

/**
 * Returns the index of the previous image, wrapping from the first to the
 * last. `index` is clamped into range first.
 */
export function prevIndex(len, index) {
  if (!Number.isFinite(len) || len <= 0) return 0;
  return (clampIndex(len, index) - 1 + len) % len;
}

/** Returns the current image item, or null when the list is empty. */
export function currentItem(state) {
  if (!state || !Array.isArray(state.items) || state.items.length === 0) return null;
  return state.items[clampIndex(state.items.length, state.index)] ?? null;
}

/** Returns a new state pointing at `index` (clamped). */
export function goTo(state, index) {
  if (!state) return createState([]);
  return { ...state, index: clampIndex(state.items.length, index) };
}

/** Returns a new state pointing at the next image (wrapping). */
export function next(state) {
  if (!state) return createState([]);
  return { ...state, index: nextIndex(state.items.length, state.index) };
}

/** Returns a new state pointing at the previous image (wrapping). */
export function prev(state) {
  if (!state) return createState([]);
  return { ...state, index: prevIndex(state.items.length, state.index) };
}

/** Returns a new state with the slideshow toggled on/off. */
export function toggleSlideshow(state) {
  if (!state) return createState([]);
  return { ...state, slideshow: !state.slideshow };
}

/** Returns a new state with the slideshow set to `on`. */
export function setSlideshow(state, on) {
  if (!state) return createState([]);
  return { ...state, slideshow: Boolean(on) };
}
