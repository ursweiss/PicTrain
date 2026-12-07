import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  MIN_INTERVAL_SECONDS,
  MIN_INTERVAL_MS,
  clampIntervalSeconds,
  intervalSecondsToMs,
  clampIntervalMs,
  nextSequentialIndex,
  createRandomOrder,
  createSlideshow,
} from "./slideshow.js";

// A tiny deterministic PRNG (LCG) so the shuffled cycle is reproducible.
function seededRng(seed = 42) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe("clampIntervalSeconds", () => {
  it("clamps to the minimum bound", () => {
    expect(clampIntervalSeconds(0)).toBe(MIN_INTERVAL_SECONDS);
    expect(clampIntervalSeconds(-3)).toBe(MIN_INTERVAL_SECONDS);
    expect(clampIntervalSeconds(0.2)).toBe(MIN_INTERVAL_SECONDS);
    expect(clampIntervalSeconds("nope")).toBe(MIN_INTERVAL_SECONDS);
    expect(clampIntervalSeconds(NaN)).toBe(MIN_INTERVAL_SECONDS);
  });

  it("keeps valid values", () => {
    expect(clampIntervalSeconds(5)).toBe(5);
    expect(clampIntervalSeconds(1)).toBe(1);
    expect(clampIntervalSeconds("3.5")).toBe(3.5);
  });
});

describe("intervalSecondsToMs / clampIntervalMs", () => {
  it("converts seconds to milliseconds with the minimum bound", () => {
    expect(intervalSecondsToMs(5)).toBe(5000);
    expect(intervalSecondsToMs(0)).toBe(MIN_INTERVAL_MS);
    expect(intervalSecondsToMs(1)).toBe(1000);
  });

  it("clamps millisecond values", () => {
    expect(clampIntervalMs(100)).toBe(MIN_INTERVAL_MS);
    expect(clampIntervalMs(2500)).toBe(2500);
    expect(clampIntervalMs(NaN)).toBe(MIN_INTERVAL_MS);
  });
});

describe("nextSequentialIndex", () => {
  it("advances and wraps around", () => {
    expect(nextSequentialIndex(3, 0)).toBe(1);
    expect(nextSequentialIndex(3, 1)).toBe(2);
    expect(nextSequentialIndex(3, 2)).toBe(0);
  });

  it("clamps the current index into range", () => {
    expect(nextSequentialIndex(3, 99)).toBe(0);
    expect(nextSequentialIndex(3, -2)).toBe(1);
  });

  it("returns 0 for an empty list", () => {
    expect(nextSequentialIndex(0, 0)).toBe(0);
  });
});

describe("createRandomOrder", () => {
  it("yields indices within range", () => {
    const order = createRandomOrder({ count: 5, rng: seededRng(42) });
    let current = 0;
    for (let i = 0; i < 30; i++) {
      const next = order.next(current, { allowReshuffle: true });
      expect(next).toBeGreaterThanOrEqual(0);
      expect(next).toBeLessThan(5);
      current = next;
    }
  });

  it("never repeats the current image (no immediate repeats)", () => {
    const order = createRandomOrder({ count: 6, rng: seededRng(7) });
    let current = 0;
    for (let i = 0; i < 40; i++) {
      const next = order.next(current, { allowReshuffle: true });
      expect(next).not.toBe(current);
      current = next;
    }
  });

  it("is exhausted after a full pass and refuses to reshuffle when not allowed", () => {
    const order = createRandomOrder({ count: 4, rng: seededRng(99) });
    expect(order.isExhausted()).toBe(false);
    for (let i = 0; i < 4; i++) {
      order.next(0, { allowReshuffle: false });
    }
    expect(order.isExhausted()).toBe(true);
    expect(order.next(0, { allowReshuffle: false })).toBeNull();
  });

  it("reshuffles for endless playback", () => {
    const order = createRandomOrder({ count: 5, rng: seededRng(1234) });
    let current = 0;
    for (let i = 0; i < 5; i++) {
      current = order.next(current, { allowReshuffle: false });
    }
    expect(order.isExhausted()).toBe(true);
    // Endless: the cycle reshuffles, avoiding an immediate repeat.
    const next = order.next(current, { allowReshuffle: true });
    expect(next).not.toBe(current);
  });

  it("resets on reset()", () => {
    const order = createRandomOrder({ count: 3, rng: seededRng(1) });
    order.next(0);
    order.reset();
    expect(order.isExhausted()).toBe(false);
  });

  it("resets on setCount()", () => {
    const order = createRandomOrder({ count: 5, rng: seededRng(1) });
    order.next(0);
    order.setCount(2);
    expect(order.isExhausted()).toBe(false);
    const next = order.next(0);
    expect(next).toBeLessThan(2);
  });

  it("returns null for an empty list", () => {
    const order = createRandomOrder({ count: 0, rng: seededRng(1) });
    expect(order.next(0)).toBeNull();
  });
});

describe("createSlideshow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts idle and transitions through play / pause / resume / stop", () => {
    const engine = createSlideshow({ count: 3, intervalMs: 1000 });
    expect(engine.getState()).toBe("idle");
    expect(engine.isPlaying()).toBe(false);

    engine.play();
    expect(engine.getState()).toBe("playing");
    expect(engine.isPlaying()).toBe(true);

    engine.pause();
    expect(engine.getState()).toBe("paused");
    expect(engine.isPaused()).toBe(true);
    expect(engine.isPlaying()).toBe(false);

    engine.resume();
    expect(engine.getState()).toBe("playing");

    engine.stop();
    expect(engine.getState()).toBe("stopped");
    expect(engine.isPlaying()).toBe(false);
  });

  it("toggle() pauses a playing engine and plays a stopped one", () => {
    const engine = createSlideshow({ count: 3, intervalMs: 1000 });
    engine.toggle();
    expect(engine.isPlaying()).toBe(true);
    engine.toggle();
    expect(engine.isPaused()).toBe(true);
    engine.toggle();
    expect(engine.isPlaying()).toBe(true);
    engine.stop();
    engine.toggle();
    expect(engine.isPlaying()).toBe(true);
  });

  it("pause() is a no-op when not playing", () => {
    const engine = createSlideshow({ count: 3, intervalMs: 1000 });
    engine.pause();
    expect(engine.getState()).toBe("idle");
  });

  it("fires onAdvance after the interval and schedules the next tick", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    expect(onAdvance).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenCalledWith(1);
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(2);
    expect(onAdvance).toHaveBeenCalledWith(2);
  });

  it("excludes the transition time from the shown interval after the first tick", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      transitionMs: 500,
      repeat: "endless",
      order: "sequential",
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    // The first tick fires after `interval` (no transition yet).
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenCalledWith(1);
    // The next tick fires after `interval + transition` (the transition is
    // excluded from the shown time).
    vi.advanceTimersByTime(1499);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onAdvance).toHaveBeenCalledTimes(2);
    expect(onAdvance).toHaveBeenCalledWith(2);
    // The third tick: another interval + transition.
    vi.advanceTimersByTime(1499);
    expect(onAdvance).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1);
    expect(onAdvance).toHaveBeenCalledTimes(3);
  });

  it("reschedules with the transition exclusion when the settings change", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      transitionMs: 0,
      repeat: "endless",
      order: "sequential",
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(1);

    // Change the transition duration — the next tick includes it.
    engine.setSettings({ transitionMs: 500 });
    vi.advanceTimersByTime(1499);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it("treats a non-positive transition duration as zero", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      transitionMs: -5,
      repeat: "endless",
      order: "sequential",
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    // The transition is excluded (0 ms) — the next tick is another 1000 ms.
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(2);
  });

  it("stops at the last image when repeat is once (sequential)", () => {
    const onAdvance = vi.fn();
    const onStop = vi.fn();
    let current = 2; // on the last image
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      repeat: "once",
      order: "sequential",
      getCurrentIndex: () => current,
      onAdvance,
      onStop,
    });
    engine.play();
    vi.advanceTimersByTime(1000);
    expect(onAdvance).not.toHaveBeenCalled();
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(engine.getState()).toBe("stopped");
    // No further ticks after stop.
    vi.advanceTimersByTime(5000);
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it("wraps around and continues when repeat is endless", () => {
    const onAdvance = vi.fn();
    let current = 2; // last image
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      repeat: "endless",
      order: "sequential",
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(1);
    expect(onAdvance).toHaveBeenCalledWith(0); // last → first
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(2);
    expect(onAdvance).toHaveBeenCalledWith(1);
  });

  it("random order never repeats the current image", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 5,
      intervalMs: 1000,
      repeat: "endless",
      order: "random",
      rng: seededRng(42),
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    for (let i = 0; i < 10; i++) {
      const before = current;
      vi.advanceTimersByTime(1000);
      expect(onAdvance).toHaveBeenLastCalledWith(expect.any(Number));
      expect(onAdvance.mock.calls[onAdvance.mock.calls.length - 1][0]).not.toBe(before);
    }
  });

  it("stops after a full cycle when repeat is once (random)", () => {
    const onAdvance = vi.fn();
    const onStop = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      repeat: "once",
      order: "random",
      rng: seededRng(42),
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
      onStop,
    });
    engine.play();
    vi.advanceTimersByTime(1000); // first tick
    vi.advanceTimersByTime(1000); // second tick
    vi.advanceTimersByTime(1000); // third tick
    vi.advanceTimersByTime(1000); // fourth tick → cycle exhausted
    expect(onStop).toHaveBeenCalledTimes(1);
    expect(engine.getState()).toBe("stopped");
  });

  it("reschedules with the new interval when settings change", () => {
    const onAdvance = vi.fn();
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      getCurrentIndex: () => 0,
      onAdvance,
    });
    engine.play();
    vi.advanceTimersByTime(600);
    engine.setSettings({ intervalMs: 500 });
    vi.advanceTimersByTime(500);
    expect(onAdvance).toHaveBeenCalledTimes(1);
  });

  it("pauses when the list empties", () => {
    const engine = createSlideshow({ count: 3, intervalMs: 1000, getCurrentIndex: () => 0 });
    engine.play();
    expect(engine.isPlaying()).toBe(true);
    engine.setCount(0);
    expect(engine.isPaused()).toBe(true);
    expect(engine.isPlaying()).toBe(false);
  });

  it("setCount resets the random cycle", () => {
    const onAdvance = vi.fn();
    let current = 0;
    const engine = createSlideshow({
      count: 5,
      intervalMs: 1000,
      order: "random",
      rng: seededRng(42),
      repeat: "once",
      getCurrentIndex: () => current,
      onAdvance: (next) => {
        onAdvance(next);
        current = next;
      },
    });
    engine.play();
    vi.advanceTimersByTime(1000); // first tick, cycle builds
    engine.setCount(2);
    // A fresh cycle is built for the new list.
    vi.advanceTimersByTime(1000);
    expect(onAdvance).toHaveBeenCalledTimes(2);
    const lastCall = onAdvance.mock.calls[1][0];
    expect(lastCall).toBeLessThan(2);
  });

  it("destroy() cancels the timer and stops the engine", () => {
    const onAdvance = vi.fn();
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      getCurrentIndex: () => 0,
      onAdvance,
    });
    engine.play();
    engine.destroy();
    expect(engine.getState()).toBe("idle");
    vi.advanceTimersByTime(5000);
    expect(onAdvance).not.toHaveBeenCalled();
  });

  it("play() is a no-op for an empty list", () => {
    const engine = createSlideshow({ count: 0, intervalMs: 1000 });
    engine.play();
    expect(engine.getState()).toBe("idle");
  });

  it("clamps the current index into range", () => {
    const onAdvance = vi.fn();
    const engine = createSlideshow({
      count: 3,
      intervalMs: 1000,
      repeat: "endless",
      getCurrentIndex: () => 99,
      onAdvance,
    });
    engine.play();
    vi.advanceTimersByTime(1000);
    // Clamped to the last image (2) → wraps to 0.
    expect(onAdvance).toHaveBeenCalledWith(0);
  });
});
