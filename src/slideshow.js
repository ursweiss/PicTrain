// Slideshow engine: interval clamping, ordering (sequential / random with no
// immediate repeats), repeat behaviour (once / endless) and the timer
// lifecycle.
//
// Pure state + timer — no DOM, no Tauri — so it is unit-testable without a
// webview. The caller owns the image list and the index; the engine decides
// where the slideshow goes and when it stops, and fires `onAdvance` /
// `onStop` callbacks. The backend mirror (src-tauri/src/slideshow.rs) holds
// the same pure rules for the Rust side.

export const MIN_INTERVAL_SECONDS = 0.5;
export const MIN_INTERVAL_MS = 500;

/** Clamps a configured interval (seconds) to the minimum bound. */
export function clampIntervalSeconds(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n <= 0) return MIN_INTERVAL_SECONDS;
  return Math.max(n, MIN_INTERVAL_SECONDS);
}

/** Clamps a configured interval (seconds) to milliseconds. */
export function intervalSecondsToMs(seconds) {
  return Math.round(clampIntervalSeconds(seconds) * 1000);
}

/** Clamps a configured interval (ms) to the minimum bound. */
export function clampIntervalMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return MIN_INTERVAL_MS;
  return Math.max(n, MIN_INTERVAL_MS);
}

/**
 * Clamps a configured transition duration (ms) — no minimum bound (a 0 ms
 * transition is a plain switch); negative/NaN values yield 0.
 */
function clampTransitionMs(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

/**
 * The next sequential index, wrapping from the last to the first image.
 * `index` is clamped into range first. Empty lists yield 0.
 */
export function nextSequentialIndex(count, index) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (n <= 0) return 0;
  const i = Math.min(Math.max(Math.floor(Number(index) || 0), 0), n - 1);
  return (i + 1) % n;
}

/**
 * A shuffled cycle of all indices with no immediate repeats.
 *
 * Each cycle is a Fisher-Yates permutation of `[0, count)`. A fresh cycle is
 * never built with `avoid` (the last-shown index) as its first element, so
 * consecutive shown images never repeat. Within a cycle every index appears
 * exactly once. `rng` is injectable for deterministic tests.
 */
export function createRandomOrder({ count = 0, rng = Math.random } = {}) {
  let n = Math.max(0, Math.floor(Number(count) || 0));
  let cycle = [];
  let cursor = 0;
  let active = false;

  function reset() {
    cycle = [];
    cursor = 0;
    active = false;
  }

  function setCount(count) {
    n = Math.max(0, Math.floor(Number(count) || 0));
    reset();
  }

  function build(avoid) {
    const idx = Array.from({ length: n }, (_, i) => i);
    for (let i = idx.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [idx[i], idx[j]] = [idx[j], idx[i]];
    }
    // Avoid an immediate repeat of the last-shown image as the first element
    // of the new cycle (only when it can be avoided).
    if (n > 1 && avoid != null && idx[0] === avoid) {
      let j;
      do {
        j = 1 + Math.floor(rng() * (n - 1));
      } while (idx[j] === avoid);
      [idx[0], idx[j]] = [idx[j], idx[0]];
    }
    cycle = idx;
    cursor = 0;
    active = true;
  }

  return {
    /**
     * Returns the next index in the cycle, or null when the cycle is exhausted
     * and reshuffling is not allowed. `avoid` is the last-shown index: a
     * freshly built cycle never starts with it.
     */
    next(avoid, { allowReshuffle = true } = {}) {
      if (n <= 0) return null;
      if (cursor >= cycle.length) {
        if (active && !allowReshuffle) return null;
        build(avoid);
      }
      const index = cycle[cursor];
      cursor += 1;
      return index;
    },
    /**
     * True when the current cycle has been fully played (the current image is
     * the last one shown). A fresh (never-built) cycle is not exhausted.
     */
    isExhausted() {
      return active && cursor >= n;
    },
    reset,
    setCount,
    getCount: () => n,
  };
}

/**
 * Creates the slideshow engine.
 *
 * Options:
 * - `intervalMs`: time the image is shown after the transition is done
 *   (clamped to the minimum bound).
 * - `transitionMs`: the transition duration — excluded from the interval: the
 *   next tick fires `interval + transitionMs` after the previous one, so the
 *   transition is not counted into the shown time. Ignored on the first tick
 *   (the first image shows for `intervalMs`).
 * - `order`: "sequential" (default) or "random".
 * - `repeat`: "once" (default) or "endless".
 * - `count`: number of images in the current list.
 * - `rng`: random source for the shuffled cycle (default Math.random).
 * - `getCurrentIndex`: returns the currently shown index (default () => 0).
 * - `onAdvance(nextIndex)`: called when the engine advances.
 * - `onStop()`: called when the engine stops at the end of the list.
 *
 * The engine is a plain state machine: idle -> playing -> paused -> stopped.
 * The timer is rescheduled on every tick and on every settings change.
 */
export function createSlideshow({
  intervalMs = 5000,
  transitionMs = 0,
  order = "sequential",
  repeat = "once",
  count = 0,
  rng = Math.random,
  getCurrentIndex = () => 0,
  onAdvance = null,
  onStop = null,
} = {}) {
  let state = "idle"; // idle | playing | paused | stopped
  let timer = null;
  let interval = clampIntervalMs(intervalMs);
  let transition = clampTransitionMs(transitionMs);
  // Whether any tick has fired yet — the transition is excluded from the
  // interval only after the first advance.
  let hasTicked = false;
  let orderMode = order === "random" ? "random" : "sequential";
  let repeatMode = repeat === "endless" ? "endless" : "once";
  let n = Math.max(0, Math.floor(Number(count) || 0));
  let random = createRandomOrder({ count: n, rng });

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function schedule() {
    clearTimer();
    if (state !== "playing") return;
    timer = setTimeout(tick, interval + (hasTicked ? transition : 0));
  }

  function nextIndex(current) {
    if (n <= 0) return null;
    if (repeatMode === "once") {
      if (orderMode === "sequential") {
        // Stop at the last image.
        if (current >= n - 1) return null;
        return current + 1;
      }
      // Random: stop when the shuffled cycle is exhausted.
      if (random.isExhausted()) return null;
      return random.next(current, { allowReshuffle: false });
    }
    // Endless: wrap around (sequential) or reshuffle (random).
    if (orderMode === "sequential") return (current + 1) % n;
    return random.next(current, { allowReshuffle: true });
  }

  function tick() {
    if (state !== "playing") return;
    hasTicked = true;
    const current = Math.min(Math.max(Math.floor(Number(getCurrentIndex()) || 0), 0), Math.max(n - 1, 0));
    const next = nextIndex(current);
    if (next === null) {
      stop();
      if (onStop) onStop();
      return;
    }
    if (onAdvance) onAdvance(next);
    if (state === "playing") schedule();
  }

  function play() {
    if (n <= 0) return;
    // Starting after a stop begins a fresh cycle.
    if (state === "stopped") random.reset();
    hasTicked = false;
    state = "playing";
    schedule();
  }

  function pause() {
    if (state !== "playing") return;
    state = "paused";
    clearTimer();
  }

  function resume() {
    if (state !== "paused") return;
    state = "playing";
    schedule();
  }

  function stop() {
    state = "stopped";
    clearTimer();
  }

  function toggle() {
    if (state === "playing") pause();
    else play();
  }

  function setSettings({ intervalMs, transitionMs, order, repeat } = {}) {
    if (intervalMs !== undefined) interval = clampIntervalMs(intervalMs);
    if (transitionMs !== undefined) transition = clampTransitionMs(transitionMs);
    if (order !== undefined) {
      const o = order === "random" ? "random" : "sequential";
      if (o !== orderMode) {
        orderMode = o;
        random.reset();
      }
    }
    if (repeat !== undefined) repeatMode = repeat === "endless" ? "endless" : "once";
    if (state === "playing") schedule(); // reschedule with the new interval
  }

  function setCount(count) {
    n = Math.max(0, Math.floor(Number(count) || 0));
    random.setCount(n);
    if (n <= 0 && state === "playing") pause(); // nothing left to play
  }

  function destroy() {
    clearTimer();
    state = "idle";
  }

  return {
    getState: () => state,
    isPlaying: () => state === "playing",
    isPaused: () => state === "paused",
    play,
    pause,
    resume,
    stop,
    toggle,
    setSettings,
    setCount,
    destroy,
  };
}
