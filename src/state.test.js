import { describe, it, expect } from "vitest";
import {
  createState,
  setList,
  clampIndex,
  nextIndex,
  prevIndex,
  currentItem,
  goTo,
  next,
  prev,
  toggleSlideshow,
  setSlideshow,
  appendToList,
} from "./state.js";

const items = [
  { path: "/a/1.jpg", name: "1.jpg" },
  { path: "/a/2.jpg", name: "2.jpg" },
  { path: "/a/3.jpg", name: "3.jpg" },
];

describe("createState", () => {
  it("creates a state at the first image with the slideshow off", () => {
    const state = createState(items);
    expect(state.items).toHaveLength(3);
    expect(state.index).toBe(0);
    expect(state.slideshow).toBe(false);
  });

  it("handles an empty list", () => {
    const state = createState([]);
    expect(state.items).toEqual([]);
    expect(state.index).toBe(0);
    expect(state.slideshow).toBe(false);
  });

  it("copies the items so the caller's array is not shared", () => {
    const source = [{ path: "/a/1.jpg", name: "1.jpg" }];
    const state = createState(source);
    state.items[0].path = "/changed";
    expect(source[0].path).toBe("/a/1.jpg");
  });
});

describe("clampIndex", () => {
  it("keeps in-range indexes", () => {
    expect(clampIndex(3, 1)).toBe(1);
    expect(clampIndex(3, 0)).toBe(0);
    expect(clampIndex(3, 2)).toBe(2);
  });

  it("clamps out-of-range indexes", () => {
    expect(clampIndex(3, 99)).toBe(2);
    expect(clampIndex(3, -5)).toBe(0);
  });

  it("returns 0 for empty or invalid lengths", () => {
    expect(clampIndex(0, 5)).toBe(0);
    expect(clampIndex(-1, 2)).toBe(0);
    expect(clampIndex(NaN, 2)).toBe(0);
  });

  it("returns 0 for non-finite indexes", () => {
    expect(clampIndex(3, NaN)).toBe(0);
    expect(clampIndex(3, Infinity)).toBe(0);
    expect(clampIndex(3, undefined)).toBe(0);
    expect(clampIndex(3, "nope")).toBe(0);
  });
});

describe("nextIndex / prevIndex", () => {
  it("moves forward and wraps from the last image to the first", () => {
    expect(nextIndex(3, 0)).toBe(1);
    expect(nextIndex(3, 1)).toBe(2);
    expect(nextIndex(3, 2)).toBe(0);
  });

  it("moves backward and wraps from the first image to the last", () => {
    expect(prevIndex(3, 0)).toBe(2);
    expect(prevIndex(3, 2)).toBe(1);
    expect(prevIndex(3, 1)).toBe(0);
  });

  it("handles a single image", () => {
    expect(nextIndex(1, 0)).toBe(0);
    expect(prevIndex(1, 0)).toBe(0);
  });

  it("handles empty and out-of-range input", () => {
    expect(nextIndex(0, 0)).toBe(0);
    expect(prevIndex(0, 0)).toBe(0);
    expect(nextIndex(3, 99)).toBe(0); // clamped to last, then wraps
    expect(prevIndex(3, 99)).toBe(1); // clamped to last, then goes back
  });
});

describe("currentItem", () => {
  it("returns the item at the current index", () => {
    const state = createState(items);
    expect(currentItem(state)).toEqual(items[0]);
    expect(currentItem({ ...state, index: 2 })).toEqual(items[2]);
  });

  it("returns null for an empty list", () => {
    expect(currentItem(createState([]))).toBeNull();
  });

  it("clamps the index instead of trusting it", () => {
    const state = { items, index: 99, slideshow: false };
    expect(currentItem(state)).toEqual(items[2]);
  });
});

describe("state transitions", () => {
  it("goTo clamps the index", () => {
    const state = createState(items);
    expect(goTo(state, 1).index).toBe(1);
    expect(goTo(state, 99).index).toBe(2);
    expect(goTo(state, -1).index).toBe(0);
  });

  it("next and prev wrap around and do not mutate the original state", () => {
    const state = createState(items);
    const nextState = next(state);
    expect(nextState.index).toBe(1);
    expect(state.index).toBe(0);

    const lastState = { ...state, index: 2 };
    expect(next(lastState).index).toBe(0);

    const firstState = { ...state, index: 0 };
    expect(prev(firstState).index).toBe(2);
  });

  it("setList replaces the list, clamps the index and resets the slideshow", () => {
    const state = { ...createState(items), slideshow: true };
    const newItems = [{ path: "/b/1.jpg", name: "1.jpg" }];
    const nextState = setList(newItems, 5);
    expect(nextState.items).toHaveLength(1);
    expect(nextState.index).toBe(0);
    expect(nextState.slideshow).toBe(false);
  });

  it("toggleSlideshow flips the flag without touching the index", () => {
    const state = createState(items);
    const on = toggleSlideshow(state);
    expect(on.slideshow).toBe(true);
    expect(on.index).toBe(state.index);
    expect(toggleSlideshow(on).slideshow).toBe(false);
  });

  it("setSlideshow sets the flag explicitly", () => {
    const state = createState(items);
    expect(setSlideshow(state, true).slideshow).toBe(true);
    expect(setSlideshow(state, false).slideshow).toBe(false);
  });

  it("handles null/undefined input gracefully", () => {
    expect(next(null).items).toEqual([]);
    expect(prev(undefined).items).toEqual([]);
    expect(toggleSlideshow(null).slideshow).toBe(false); // empty state, not toggled
    expect(setSlideshow(null, true).items).toEqual([]);
  });
});

describe("appendToList", () => {
  it("appends new items and preserves the current index", () => {
    const state = createState(items);
    const next = appendToList(state, [
      { path: "/a/4.jpg", name: "4.jpg" },
      { path: "/a/5.jpg", name: "5.jpg" },
    ]);
    expect(next.items.length).toBe(5);
    expect(next.items[0].name).toBe("1.jpg");
    expect(next.index).toBe(state.index);
  });

  it("skips items whose path is already in the list", () => {
    const state = createState(items);
    const next = appendToList(state, [
      { path: "/a/2.jpg", name: "2.jpg" },
      { path: "/a/4.jpg", name: "4.jpg" },
    ]);
    expect(next.items.length).toBe(4);
    expect(next.items.map((i) => i.name)).toContain("4.jpg");
  });

  it("keeps the slideshow state", () => {
    const state = { ...createState(items), slideshow: true };
    const next = appendToList(state, [{ path: "/a/4.jpg", name: "4.jpg" }]);
    expect(next.slideshow).toBe(true);
  });

  it("returns a fresh state for an invalid source", () => {
    expect(appendToList(null, [{ path: "/a/1.jpg", name: "1.jpg" }]).items.length).toBe(1);
  });
});
