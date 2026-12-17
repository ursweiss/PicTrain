import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock the Tauri bridges so the full bootstrap flow runs in jsdom. The
// mocks are self-contained factories; the drag-drop handler is captured so
// tests can fire a simulated drop.

vi.mock("@tauri-apps/api/core", () => {
  const items = [
    { path: "/photos/a.jpg", name: "a.jpg" },
    { path: "/photos/b.jpg", name: "b.jpg" },
    { path: "/photos/c.jpg", name: "c.jpg" },
  ];
  return {
    convertFileSrc: (p) => `test://${p}`,
    isTauri: () => true,
    invoke: vi.fn(async (name, args) => {
      if (name === "get_settings") return {};
      if (name === "get_startup_paths") return [];
      if (name === "save_settings") return undefined;
      if (name === "open_images") {
        if (args && args.paths && args.paths.includes("/missing")) {
          throw new Error("no supported images found in the selected paths");
        }
        return items;
      }
      if (name === "scan_folder") return items;
      if (name === "ensure_thumbnail") return { path: `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}` };
      if (name === "get_cache_info") return { thumbnails: { bytes: 0, files: 0 } };
      if (name === "clear_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "cleanup_cache") return { removedBytes: 0, removedFiles: 0 };
      throw new Error(`unexpected command ${name}`);
    }),
  };
});

vi.mock("@tauri-apps/api/webview", () => {
  let handler = null;
  return {
    getCurrentWebview: () => ({
      onDragDropEvent: async (h) => {
        handler = h;
        return () => {};
      },
    }),
    __getDragDropHandler: () => handler,
  };
});

vi.mock("@tauri-apps/api/event", () => {
  const handlers = {};
  return {
    listen: async (event, h) => {
      handlers[event] = h;
      return () => {};
    },
    __getPointerLeftHandler: () => handlers["pointer-left-window"] ?? null,
    __getPointerEnteredHandler: () => handlers["pointer-entered-window"] ?? null,
  };
});

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => ["/photos/a.jpg"]),
}));

// The window API is mocked with a fake that records calls, so tests can
// assert what the fullscreen buttons and the quit shortcut do.
vi.mock("@tauri-apps/api/window", () => {
  const calls = {
    setFullscreen: [],
    close: false,
    isFullscreen: false,
    minimize: 0,
    toggleMaximize: 0,
    startDragging: 0,
    isMaximized: false,
  };
  const fakeWindow = {
    setFullscreen: vi.fn(async (value) => {
      calls.setFullscreen.push(value);
      calls.isFullscreen = Boolean(value);
    }),
    isFullscreen: vi.fn(async () => calls.isFullscreen),
    close: vi.fn(async () => {
      calls.close = true;
    }),
    minimize: vi.fn(async () => {
      calls.minimize += 1;
    }),
    toggleMaximize: vi.fn(async () => {
      calls.toggleMaximize += 1;
      calls.isMaximized = !calls.isMaximized;
    }),
    isMaximized: vi.fn(async () => calls.isMaximized),
    startDragging: vi.fn(async () => {
      calls.startDragging += 1;
    }),
  };
  return {
    getCurrentWindow: () => fakeWindow,
    __getWindowCalls: () => calls,
  };
});

const { bootstrap, __getViewer } = await import("./main.js");
const { __getDragDropHandler } = await import("@tauri-apps/api/webview");
const { __getPointerLeftHandler, __getPointerEnteredHandler } = await import("@tauri-apps/api/event");
const { open } = await import("@tauri-apps/plugin-dialog");
const { invoke } = await import("@tauri-apps/api/core");
const { __getWindowCalls } = await import("@tauri-apps/api/window");

function tick(ms = 30) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function key(keyValue, opts = {}) {
  document.dispatchEvent(
    new KeyboardEvent("keydown", { key: keyValue, bubbles: true, ...opts }),
  );
}

describe("bootstrap", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
  });

  it("renders the landing screen when no CLI arguments are passed", async () => {
    await bootstrap();
    expect(document.querySelector(".landing")).toBeTruthy();
    expect(document.querySelector(".landing-open")).toBeTruthy();
    expect(document.querySelector(".landing-drop")).toBeTruthy();
  });

  it("opens images through the file dialog and renders the viewer", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    expect(open).toHaveBeenCalled();
    const viewer = document.querySelector(".viewer");
    expect(viewer).toBeTruthy();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
    expect(document.querySelector(".viewer-name").textContent).toBe("a.jpg");
  });

  it("navigates with the arrow keys, wrapping around at both ends", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");

    key("ArrowRight");
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");

    key("ArrowRight");
    expect(document.querySelector(".viewer-counter").textContent).toBe("3 / 3");

    // Wraps from the last image to the first.
    key("ArrowRight");
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");

    // Wraps from the first image to the last.
    key("ArrowLeft");
    expect(document.querySelector(".viewer-counter").textContent).toBe("3 / 3");
  });

  it("does not show the chrome on keyboard navigation", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewer = document.querySelector(".viewer");
    // The chrome is hidden by default — keyboard navigation must not show it.
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    key("ArrowRight");
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    key("ArrowLeft");
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    key(" ");
    expect(viewer.classList.contains("overlay-visible")).toBe(false);
  });

  it("does not show the chrome on wheel interaction", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewer = document.querySelector(".viewer");
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    const stage = document.querySelector(".viewer-stage");
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(viewer.classList.contains("overlay-visible")).toBe(false);
  });

  it("navigates with the on-screen arrow buttons", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    document.querySelector(".viewer-arrow-next").click();
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");

    document.querySelector(".viewer-arrow-prev").click();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });

  it("toggles the slideshow with Space (no footer button — mode is reflected on the viewer)", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewer = document.querySelector(".viewer");
    expect(viewer.classList.contains("slideshow-mode")).toBe(false);
    // The footer has no slideshow button anymore (entering/exiting is driven by the shortcut, activity bar and pill).
    expect(document.querySelector(".viewer-slideshow")).toBeNull();

    key(" ");
    expect(viewer.classList.contains("slideshow-mode")).toBe(true);

    key(" ");
    expect(viewer.classList.contains("slideshow-mode")).toBe(false);
  });

  it("does not toggle the slideshow when Space is pressed on a button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const zoomInBtn = document.querySelector(".viewer-zoom-in");
    zoomInBtn.focus();
    // Dispatch on the button itself (like a real keypress) — its target is the
    // focused button, which owns Space natively.
    zoomInBtn.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    await tick();
    // The app-level handler must not double-toggle the slideshow.
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(false);
    expect(document.querySelector(".viewer-slideshow")).toBeNull(); // no footer slideshow button exists
  });

  it("loads images on drag & drop (replacing the current list)", async () => {
    await bootstrap();
    const handler = __getDragDropHandler();
    expect(handler).toBeTruthy();

    handler({ payload: { type: "drop", paths: ["/photos"] } });
    await tick();

    expect(document.querySelector(".viewer")).toBeTruthy();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });

  it("hides the chrome when the backend emits pointer-left-window", async () => {
    await bootstrap();
    const handler = __getPointerLeftHandler();
    expect(handler).toBeTruthy();

    // Open the viewer so the overlay exists, then make the chrome visible.
    document.querySelector(".landing-open").click();
    await tick();
    const viewer = document.querySelector(".viewer");
    viewer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(viewer.classList.contains("overlay-visible")).toBe(true);

    // Simulate the backend's native pointer-left-window event.
    handler();
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    // A trailing pointermove must not re-show the chrome.
    viewer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    expect(viewer.classList.contains("overlay-visible")).toBe(false);
  });

  it("shows the chrome again when the backend emits pointer-entered-window", async () => {
    await bootstrap();
    const leftHandler = __getPointerLeftHandler();
    const enteredHandler = __getPointerEnteredHandler();
    expect(leftHandler).toBeTruthy();
    expect(enteredHandler).toBeTruthy();

    // Open the viewer so the overlay exists, then hide via the left event.
    document.querySelector(".landing-open").click();
    await tick();
    const viewer = document.querySelector(".viewer");
    viewer.dispatchEvent(new PointerEvent("pointermove", { bubbles: true }));
    leftHandler();
    expect(viewer.classList.contains("overlay-visible")).toBe(false);

    // The pointer re-enters — the chrome shows again.
    enteredHandler();
    expect(viewer.classList.contains("overlay-visible")).toBe(true);
  });

  it("shows an error banner when the open fails", async () => {
    await bootstrap();
    const handler = __getDragDropHandler();
    handler({ payload: { type: "drop", paths: ["/missing"] } });
    await tick();

    const banner = document.querySelector(".app-error");
    expect(banner).toBeTruthy();
    expect(banner.textContent).toContain("no supported images");
  });

  it("prevents the default context menu on right-click", async () => {
    await bootstrap();
    // dispatchEvent returns false when the event was canceled (preventDefault).
    const event = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    expect(document.dispatchEvent(event)).toBe(false);

    // The prevention is app-wide — landing, viewer and modal alike.
    document.querySelector(".landing-open").click();
    await tick();
    const viewerEvent = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    expect(document.dispatchEvent(viewerEvent)).toBe(false);
  });
});


describe("Fullscreen buttons", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
    invoke.mockClear();
    // Reset the implementation.
    invoke.mockImplementation(async (name, args) => {
      if (name === "get_settings") return {};
      if (name === "get_startup_paths") return [];
      if (name === "save_settings") return undefined;
      if (name === "open_images") {
        return [
          { path: "/photos/a.jpg", name: "a.jpg" },
          { path: "/photos/b.jpg", name: "b.jpg" },
          { path: "/photos/c.jpg", name: "c.jpg" },
        ];
      }
      if (name === "ensure_thumbnail") return { path: `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}` };
      if (name === "get_cache_info") return { thumbnails: { bytes: 0, files: 0 } };
      if (name === "clear_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "cleanup_cache") return { removedBytes: 0, removedFiles: 0 };
      throw new Error(`unexpected command ${name}`);
    });
    const calls = __getWindowCalls();
    calls.setFullscreen.length = 0;
    calls.isFullscreen = false;
  });

  it("toggles fullscreen from the landing topbar and reflects it on the button", async () => {
    await bootstrap();
    const calls = __getWindowCalls();
    const btn = document.querySelector(".landing-fullscreen");
    expect(btn).toBeTruthy();
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');

    btn.click();
    await tick();
    expect(calls.setFullscreen).toEqual([true]);
    expect(btn.innerHTML).toContain('data-icon="exit-fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("true");

    btn.click();
    await tick();
    expect(calls.setFullscreen).toEqual([true, false]);
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  });

  it("toggles fullscreen from the viewer footer and reflects it", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();
    const calls = __getWindowCalls();
    const btn = document.querySelector(".viewer-fullscreen");
    expect(btn.getAttribute("aria-pressed")).toBe("false");

    btn.click();
    await tick();
    expect(calls.setFullscreen).toEqual([true]);
    expect(btn.innerHTML).toContain('data-icon="exit-fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("true");

    btn.click();
    await tick();
    expect(calls.setFullscreen).toEqual([true, false]);
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  });

  it("reflects fullscreen state on the viewer button via the keyboard shortcut", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();
    const calls = __getWindowCalls();
    const btn = document.querySelector(".viewer-fullscreen");

    key("f");
    await tick();
    expect(calls.setFullscreen).toEqual([true]);
    expect(btn.innerHTML).toContain('data-icon="exit-fullscreen"');

    key("f");
    await tick();
    expect(calls.setFullscreen).toEqual([true, false]);
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
  });

  it("reflects fullscreen state on the landing button via the keyboard shortcut", async () => {
    await bootstrap();
    const calls = __getWindowCalls();
    const btn = document.querySelector(".landing-fullscreen");

    key("f");
    await tick();
    expect(calls.setFullscreen).toEqual([true]);
    expect(btn.innerHTML).toContain('data-icon="exit-fullscreen"');

    key("f");
    await tick();
    expect(calls.setFullscreen).toEqual([true, false]);
    expect(btn.innerHTML).toContain('data-icon="fullscreen"');
  });
});

describe("Unload images", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
    invoke.mockClear();
    // Reset the implementation.
    invoke.mockImplementation(async (name, args) => {
      if (name === "get_settings") return {};
      if (name === "get_startup_paths") return [];
      if (name === "save_settings") return undefined;
      if (name === "open_images") {
        return [
          { path: "/photos/a.jpg", name: "a.jpg" },
          { path: "/photos/b.jpg", name: "b.jpg" },
          { path: "/photos/c.jpg", name: "c.jpg" },
        ];
      }
      if (name === "ensure_thumbnail") return { path: `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}` };
      if (name === "get_cache_info") return { thumbnails: { bytes: 0, files: 0 } };
      if (name === "clear_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "cleanup_cache") return { removedBytes: 0, removedFiles: 0 };
      throw new Error(`unexpected command ${name}`);
    });
    const calls = __getWindowCalls();
    calls.setFullscreen.length = 0;
    calls.isFullscreen = false;
  });

  async function openViewer() {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();
    expect(document.querySelector(".viewer")).toBeTruthy();
  }

  it("unloads the images and shows the landing page via the home button", async () => {
    await openViewer();
    document.querySelector(".viewer-home").click();
    await tick();

    // The viewer is gone, the landing is back, the list is cleared.
    expect(document.querySelector(".viewer")).toBeNull();
    expect(document.querySelector(".landing")).toBeTruthy();
    expect(document.querySelector(".landing-open")).toBeTruthy();
  });

  it("unloads the images and shows the landing page via the Ctrl/Cmd+Backspace shortcut", async () => {
    await openViewer();
    key("Backspace", { ctrlKey: true });
    await tick();

    expect(document.querySelector(".viewer")).toBeNull();
    expect(document.querySelector(".landing")).toBeTruthy();
  });

  it("stops the slideshow engine when unloading from a running slideshow", async () => {
    await openViewer();
    key(" "); // start the slideshow
    await tick();
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(true);

    // Escape exits slideshow mode (browsing mode) — Ctrl/Cmd+Backspace unloads there.
    key("Escape");
    await tick();
    key("Backspace", { ctrlKey: true });
    await tick();

    expect(document.querySelector(".viewer")).toBeNull();
    expect(document.querySelector(".landing")).toBeTruthy();
  });

  it("is inert in slideshow mode", async () => {
    await openViewer();
    key(" "); // start the slideshow
    await tick();
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(true);

    key("Backspace", { ctrlKey: true });
    await tick();

    // The viewer stays, the slideshow keeps running, the landing is untouched.
    expect(document.querySelector(".viewer")).toBeTruthy();
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(true);
    expect(document.querySelector(".landing")).toBeNull();
    expect(document.querySelector(".viewer-slideshow-pill")).toBeTruthy();
  });

  it("is a no-op on the landing screen", async () => {
    await bootstrap();
    // Already on the landing — the shortcut must not throw or re-render.
    key("Backspace", { ctrlKey: true });
    await tick();
    expect(document.querySelector(".landing")).toBeTruthy();
    expect(document.querySelector(".viewer")).toBeNull();
  });

  it("re-opening images after unload works", async () => {
    await openViewer();
    document.querySelector(".viewer-home").click();
    await tick();
    expect(document.querySelector(".landing")).toBeTruthy();

    // Re-open — the viewer renders fresh.
    document.querySelector(".landing-open").click();
    await tick();
    expect(document.querySelector(".viewer")).toBeTruthy();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });
});

describe("Phase 2: append / wheel / settings / shortcuts", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
    invoke.mockClear();
  });

  function setSettingsMock(settings) {
    invoke.mockImplementation(async (name, args) => {
      if (name === "get_settings") return settings;
      if (name === "get_startup_paths") return [];
      if (name === "save_settings") return undefined;
      if (name === "ensure_thumbnail") return { path: `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}` };
      if (name === "get_cache_info") return { thumbnails: { bytes: 0, files: 0 } };
      if (name === "clear_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "cleanup_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "open_images") {
        if (args && args.paths && args.paths.includes("/missing")) {
          throw new Error("no supported images found in the selected paths");
        }
        return [
          { path: "/photos/a.jpg", name: "a.jpg" },
          { path: "/photos/b.jpg", name: "b.jpg" },
          { path: "/photos/c.jpg", name: "c.jpg" },
        ];
      }
      if (name === "scan_folder") return [];
      throw new Error(`unexpected command ${name}`);
    });
  }

  it("drag & drop appends when the setting is add-to-list", async () => {
    setSettingsMock({ folderHandling: { recursive: false, replace: false } });
    await bootstrap();
    const handler = __getDragDropHandler();
    handler({ payload: { type: "drop", paths: ["/photos"] } });
    await tick();

    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");

    // Drop a second time — the list is appended (deduped by path), not replaced.
    handler({ payload: { type: "drop", paths: ["/photos"] } });
    await tick();
    // All items are duplicates of the existing list, so the counter stays 1 / 3.
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });

  it("drag & drop replaces when the setting is replace", async () => {
    setSettingsMock({ folderHandling: { recursive: false, replace: true } });
    await bootstrap();
    const handler = __getDragDropHandler();
    handler({ payload: { type: "drop", paths: ["/photos"] } });
    await tick();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });

  it("wheel zooms when the wheel function is zoom", async () => {
    setSettingsMock({ mouseWheelFunction: "zoom" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1); // fit mode

    const stage = document.querySelector(".viewer-stage");
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(viewerHandle.getZoom()).toBeGreaterThan(1); // zoomed in
  });

  it("switches to the opposite wheel function while the configured modifier is held (ctrl default)", async () => {
    // Default settings: wheel steps through images (prev/next). Hold Ctrl → zoom takes over.
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1); // fit
    const stage = document.querySelector(".viewer-stage");
    await tick(120); // let any earlier wheel event settle (30 ms coalesce window)

    // Without the modifier: steps through images (unchanged behavior).
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
    await tick(120); // let the next-previous throttle settle (90 ms zoom window below is also covered)

    // Holding Ctrl → zoom in/out instead (opposite of next-previous).
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, ctrlKey: true, bubbles: true, cancelable: true }));
    expect(viewerHandle.getZoom()).toBeGreaterThan(1); // zoomed in — the modifier switched modes
  });

  it("switches the zoom function to next/previous while the configured modifier is held (zoom base)", async () => {
    setSettingsMock({ mouseWheelFunction: "zoom" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1); // fit
    const stage = document.querySelector(".viewer-stage");
    await tick(120); // let any earlier wheel event settle (90 ms zoom window is covered by this too)

    // Holding Ctrl → steps through images (opposite of zoom). No modifier would stay zooming —
    // this event uses the step path, so only one image steps (not a zoom).
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3"); // stepped, not zoomed
    expect(viewerHandle.getZoom()).toBe(1); // zoom unchanged — the modifier switched modes
  });

  it("honors a non-default wheel modifier (alt) — only that key switches the mode", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous", mouseWheelModifier: "alt" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1); // fit
    const stage = document.querySelector(".viewer-stage");
    await tick(120); // let any earlier wheel event settle (30 ms coalesce window)

    // Ctrl held but NOT the configured modifier → still steps through images.
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
    await tick(120); // let the step settle (90 ms zoom window below is also covered)
    // The configured modifier held → switches to zoom.
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, altKey: true, bubbles: true, cancelable: true }));
    expect(viewerHandle.getZoom()).toBeGreaterThan(1);
  });

  it("wheel steps to the next image when the wheel function is next-previous", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
  });

  it("steps one image per click on a fast flick", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    const click = async (deltaY = 100) => {
      await tick(40); // let the previous step settle (the coalesce window is 30 ms)
      stage.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
    };

    await click();
    await click();
    expect(document.querySelector(".viewer-counter").textContent).toBe("3 / 3");
    await click();
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3"); // wraps

    await click(-100);
    await click(-100);
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3"); // wraps backward
  });

  it("steps one image per event regardless of the delta scale", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    // Two very different delta scales — a single click each, one image per event.
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 200, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
    await tick(40);
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 50, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("3 / 3");
  });

  it("coalesces browser-split events into one step", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    // A browser splitting one notch into two events within 30 ms — one step.
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true, cancelable: true }));
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
  });

  it("holds one direction through a mixed-sign burst (deceleration cannot flip the gesture)", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    // A trackpad flick with a deceleration tail: small same-direction events
    // mixed with opposite-sign ones inside one burst. The direction must be
    // established once and held — the images may not flap back and forth.
    const stream = [40, 42, -6, 14, -8, 10];
    for (const deltaY of stream) {
      stage.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
    }
    // One forward step (first event in the burst, throttled) — and nothing back.
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
  });

  it("re-establishes the direction after a pause — deliberate reversals still work", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    // Forward burst, then a pause long enough to end the gesture — reversing
    // is deliberate and must land.
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
    await tick(120); // end the burst (the gesture gap is 30 ms)
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");
  });

  it("holds the zoom direction through a mixed-sign burst (no alternating zoom)", async () => {
    setSettingsMock({ mouseWheelFunction: "zoom" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1); // fit mode
    const stage = document.querySelector(".viewer-stage");
    // Dense burst of mixed signs — the zoom must hold its direction, never flip.
    for (const deltaY of [-40, 8, -42, 6]) {
      stage.dispatchEvent(new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true }));
    }
    expect(viewerHandle.getZoom()).toBeGreaterThan(1); // zoomed in once, never back out
  });

  it("opens the settings modal with the settings button in the viewer", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const settingsBtn = document.querySelector(".viewer-settings");
    expect(settingsBtn).toBeTruthy();
    settingsBtn.click();
    await tick();

    const modal = document.querySelector(".settings-modal");
    expect(modal).toBeTruthy();
    modal.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();
  });

  it("opens the settings modal with the settings button on the landing screen", async () => {
    await bootstrap();

    const settingsBtn = document.querySelector(".landing-settings");
    expect(settingsBtn).toBeTruthy();
    settingsBtn.click();
    await tick();

    const modal = document.querySelector(".settings-modal");
    expect(modal).toBeTruthy();
    modal.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();
  });

  it("opens the settings modal with the settings shortcut and closes with Cancel", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(",", { ctrlKey: true });
    await tick();
    const modal = document.querySelector(".settings-modal");
    expect(modal).toBeTruthy();

    modal.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("persists settings through Apply and keeps the modal open", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(",", { ctrlKey: true });
    await tick();
    const modal = document.querySelector(".settings-modal");
    modal.querySelector('.settings-tab[data-tab="files"]').click();
    modal.querySelector(".settings-recursive").click();
    modal.querySelector('.settings-modal-footer [data-action="apply"]').click();
    await tick();

    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBeGreaterThan(0);
    const savedSettings = saved[saved.length - 1][1].settings;
    expect(savedSettings.folderHandling.recursive).toBe(true);
    expect(savedSettings.shortcuts).toBeTruthy();

    // Apply keeps the modal open.
    expect(document.querySelector(".settings-modal")).toBeTruthy();

    // Close it so later tests are not affected.
    document.querySelector(".settings-modal").querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();
  });

  it("toggles the thumbnails banner with the toggle-thumbnails shortcut", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewer = document.querySelector(".viewer");
    expect(viewer.classList.contains("thumbnails-pinned")).toBe(false);
    key("t");
    expect(viewer.classList.contains("thumbnails-pinned")).toBe(true);
    key("t");
    expect(viewer.classList.contains("thumbnails-pinned")).toBe(false);
  });

  it("shows the thumbnail strip with thumbnails for the visible window", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const strip = document.querySelector(".viewer-thumbnails");
    expect(strip).toBeTruthy();
    const thumbs = strip.querySelectorAll(".thumb");
    expect(thumbs.length).toBeGreaterThan(0);
  });

  it("zooms to 100% with the zoom-to-100% shortcut", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    const img = document.querySelector(".viewer-image");
    const stage = document.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    img.dispatchEvent(new Event("load"));

    key("9");
    // Fit is 0.5 for a 1600x1200 image in an 800x600 stage; 100% → zoom 2.
    expect(viewerHandle.getZoom()).toBeCloseTo(2);
  });

  it("zooms in and out with the keyboard shortcuts", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    expect(viewerHandle.getZoom()).toBe(1);

    key("+");
    expect(viewerHandle.getZoom()).toBeCloseTo(1.25);
    key("+");
    expect(viewerHandle.getZoom()).toBeCloseTo(1.5625);
    key("-");
    expect(viewerHandle.getZoom()).toBeCloseTo(1.25);
    key("-");
    expect(viewerHandle.getZoom()).toBeCloseTo(1);
  });

  it("pans the image with Ctrl/Shift+Arrow shortcuts (small and large steps, settings-driven)", async () => {
    setSettingsMock({ panStepSmall: 64, panStepLarge: 256 });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    // Zoom in until the image overflows (1600x1200 image, 800x600 stage).
    const img = document.querySelector(".viewer-image");
    const stage = document.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", { configurable: true, value: () => ({ width: 800, height: 600 }) });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    img.dispatchEvent(new Event("load")); // teach the viewer the natural size
    key("+"); // zoom 1 → 1.25 (rendered ~1000x750 — overflows)
    key("+"); // zoom 1.25 → 1.5625 (rendered ~1250x938)
    expect(viewerHandle.getZoom()).toBeCloseTo(1.5625, 5);
    expect(viewerHandle.getPan()).toEqual({ x: 0, y: 0 }); // centered (pointer outside → center anchor)

    // Convention: the arrow moves the visible region toward that direction (the image content
    // shifts opposite — like standard scrolling). Small step for Ctrl, large for Shift.
    key("ArrowLeft", { ctrlKey: true }); // small step — visible region moves left (content shifts right)
    expect(viewerHandle.getPan().x).toBeCloseTo(64, 5);
    key("ArrowRight", { shiftKey: true }); // large step — region moves right (64 - 256, within the ~225px clamp)
    expect(viewerHandle.getPan().x).toBeCloseTo(-192, 5);
    key("ArrowDown", { ctrlKey: true }); // small step — region moves down (content shifts up)
    expect(viewerHandle.getPan().y).toBeCloseTo(-64, 5);
    // Out-of-range pan is clamped by the edge constraint (never inside the window).
    key("ArrowLeft", { ctrlKey: true }); // +64 → -128 (still within the ~225px clamp)
    expect(viewerHandle.getPan().x).toBeCloseTo(-128, 5);
    key("ArrowRight", { shiftKey: true }); // -256 → -384 → clamped to max |panX| (~225)
    expect(viewerHandle.getPan().x).toBeCloseTo(-225, 1);
  });

  it("toggles fit/original zoom with the toggle shortcut (.)", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    const img = document.querySelector(".viewer-image");
    const stage = document.querySelector(".viewer-stage");
    Object.defineProperty(stage, "getBoundingClientRect", {
      configurable: true,
      value: () => ({ width: 800, height: 600 }),
    });
    Object.defineProperty(img, "naturalWidth", { configurable: true, get: () => 1600 });
    Object.defineProperty(img, "naturalHeight", { configurable: true, get: () => 1200 });
    img.dispatchEvent(new Event("load"));

    // Fit (zoom 1, rendered at fit) → toggle to original: fit is 0.5 for a
    // 1600x1200 image in an 800x600 stage; 100% → zoom 2.
    key(".");
    expect(viewerHandle.getZoom()).toBeCloseTo(2);
    // At original → toggle back to fit.
    key(".");
    expect(viewerHandle.getZoom()).toBe(1);
    // Any other level (zoomed in) → switch to fit first.
    key("+");
    expect(viewerHandle.getZoom()).toBeCloseTo(1.25);
    key(".");
    expect(viewerHandle.getZoom()).toBe(1);
  });

  it("keeps the zoom when the slideshow engine re-renders the same image", async () => {
    setSettingsMock({});
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewerHandle = __getViewer();
    key("+");
    key("+");
    expect(viewerHandle.getZoom()).toBeCloseTo(1.5625);

    // A render triggered without an item change (e.g. the slideshow engine
    // re-rendering the current image) must not snap the zoom back to fit.
    const item = document.querySelector(".viewer-name").textContent;
    expect(item).toBeTruthy();
    // Trigger a same-item re-render through the viewer's own setItem path —
    // the engine calls renderCurrent on every play/pause toggle.
    viewerHandle.setItem(
      { path: "/photos/a.jpg", name: item },
      { index: 0, total: 3 },
    );
    expect(viewerHandle.getZoom()).toBeCloseTo(1.5625);
  });

  it("opens the folder dialog with the open-folder shortcut", async () => {
    setSettingsMock({});
    await bootstrap();

    key("o", { ctrlKey: true, shiftKey: true });
    await tick();

    expect(open).toHaveBeenCalledWith(expect.objectContaining({ directory: true }));
  });
});

describe("Phase 3: slideshow mode", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
    invoke.mockClear();
  });

  function exitSlideshowViaPill() {
    const exitBtn = document.querySelector(".viewer-slideshow-pill-exit");
    if (exitBtn) exitBtn.click();
  }

  it("entering slideshow mode hides browsing chrome and shows the pill", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const viewer = document.querySelector(".viewer");
    expect(viewer.classList.contains("slideshow-mode")).toBe(false);

    key(" ");
    expect(viewer.classList.contains("slideshow-mode")).toBe(true);
    expect(document.querySelector(".viewer-slideshow-pill")).toBeTruthy();
    // The browsing activity bar is hidden in slideshow mode (CSS-driven).
    expect(viewer.classList.contains("slideshow-mode")).toBe(true);

    exitSlideshowViaPill();
    expect(viewer.classList.contains("slideshow-mode")).toBe(false);
  });

  it("exits slideshow mode with Escape", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(true);

    key("Escape");
    expect(document.querySelector(".viewer").classList.contains("slideshow-mode")).toBe(false);
  });

  it("pauses and resumes the engine with the pill play button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const playBtn = document.querySelector(".viewer-slideshow-pill-play");
    expect(playBtn.getAttribute("aria-pressed")).toBe("true");
    expect(playBtn.getAttribute("aria-label")).toBe("Pause slideshow");

    playBtn.click();
    expect(playBtn.getAttribute("aria-pressed")).toBe("false");
    expect(playBtn.getAttribute("aria-label")).toBe("Play slideshow");

    playBtn.click();
    expect(playBtn.getAttribute("aria-pressed")).toBe("true");

    exitSlideshowViaPill();
  });

  it("toggles the order from the pill and persists it", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const orderBtn = document.querySelector(".viewer-slideshow-pill-order");
    expect(orderBtn.textContent).toBe("Sequential");

    orderBtn.click();
    await tick();

    expect(orderBtn.textContent).toBe("Random");
    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[saved.length - 1][1].settings.slideshow.order).toBe("random");

    exitSlideshowViaPill();
  });

  it("toggles the repeat from the pill and persists it", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const repeatBtn = document.querySelector(".viewer-slideshow-pill-repeat");
    expect(repeatBtn.textContent).toBe("Once");

    repeatBtn.click();
    await tick();

    expect(repeatBtn.textContent).toBe("Endless");
    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[saved.length - 1][1].settings.slideshow.repeat).toBe("endless");

    exitSlideshowViaPill();
  });

  it("selects the transition from the pill menu and persists it", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const transitionBtn = document.querySelector(".viewer-slideshow-pill-transition");
    expect(transitionBtn.textContent).toContain("Simple");

    // Open the upward menu and pick "Fade".
    transitionBtn.click();
    await tick();
    const menu = document.querySelector(".viewer-slideshow-pill-transition-menu");
    expect(menu.hidden).toBe(false);
    menu.querySelector('[data-value="fade"]').click();
    await tick();

    expect(transitionBtn.textContent).toContain("Fade");
    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[saved.length - 1][1].settings.slideshow.transition).toBe("fade");

    // And "Slide".
    transitionBtn.click();
    await tick();
    menu.querySelector('[data-value="slide"]').click();
    await tick();
    expect(transitionBtn.textContent).toContain("Slide");
    const saved2 = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved2[saved2.length - 1][1].settings.slideshow.transition).toBe("slide");

    exitSlideshowViaPill();
  });

  it("applies the transition to the viewer when changed from the pill menu", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    document.querySelector(".viewer-slideshow-pill-transition").click();
    await tick();
    document.querySelector(".viewer-slideshow-pill-transition-menu").querySelector('[data-value="fade"]').click();
    await tick();

    // The viewer now runs the fade transition — navigating hides the image
    // before the swap (is-hidden), then reveals it on load.
    key("ArrowRight");
    await tick();
    const img = document.querySelector(".viewer-image");
    expect(img.classList.contains("is-entering")).toBe(true);

    img.dispatchEvent(new Event("load"));
    expect(img.classList.contains("is-entering")).toBe(false);

    exitSlideshowViaPill();
  });

  // PT-8: the settings modal path must propagate the transition to the live
  // viewer (and the running engine) like the pill menu does — otherwise a
  // modal change only takes effect after the viewer is rebuilt.
  it("applies the transition and duration from the settings modal to the viewer", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    // Run in slideshow mode — transitions only animate there. The settings
    // shortcut is not gated in slideshow mode (the footer button is hidden).
    key(" ");
    key(",", { ctrlKey: true });
    await tick();
    const modal = document.querySelector(".settings-modal");
    expect(modal).toBeTruthy();
    modal.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const select = modal.querySelector(".settings-transition");
    select.value = "fade";
    select.dispatchEvent(new Event("change"));
    const duration = modal.querySelector(".settings-transition-duration");
    duration.value = "0.8";
    duration.dispatchEvent(new Event("input"));
    modal.querySelector('.settings-modal-footer [data-action="apply"]').click();
    await tick();
    // Close the modal — the global keydown handler ignores keys while it is open.
    document.querySelector(".settings-modal").querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();

    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved[saved.length - 1][1].settings.slideshow.transition).toBe("fade");
    expect(saved[saved.length - 1][1].settings.slideshow.transitionDuration).toBe(0.8);

    // The live viewer runs the new transition and duration — navigating snaps
    // the image into the fade entry state.
    const img = document.querySelector(".viewer-image");
    key("ArrowRight");
    await tick();
    expect(img.classList.contains("is-entering")).toBe(true);
    expect(img.style.getPropertyValue("--transition-duration")).toBe("0.8s");

    exitSlideshowViaPill();
  });

  it("closes the menu when selecting the already-active transition", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    document.querySelector(".viewer-slideshow-pill-transition").click();
    await tick();
    const menu = document.querySelector(".viewer-slideshow-pill-transition-menu");
    expect(menu.hidden).toBe(false);
    // Select the current value — no save, but the menu closes.
    menu.querySelector('[data-value="simple"]').click();
    await tick();
    expect(menu.hidden).toBe(true);
    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBe(0);

    exitSlideshowViaPill();
  });

  it("pauses the engine when the list is re-opened", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const viewer = document.querySelector(".viewer");
    expect(viewer.classList.contains("slideshow-mode")).toBe(true);
    expect(document.querySelector(".viewer-slideshow-pill-play").getAttribute("aria-pressed")).toBe("true");

    // Drop a fresh list — the viewer is rebuilt and the engine stopped.
    const handler = __getDragDropHandler();
    handler({ payload: { type: "drop", paths: ["/photos"] } });
    await tick();

    // The mode is preserved, the pill is back in a paused state.
    const newViewer = document.querySelector(".viewer");
    expect(newViewer.classList.contains("slideshow-mode")).toBe(true);
    expect(document.querySelector(".viewer-slideshow-pill-play").getAttribute("aria-pressed")).toBe("false");

    exitSlideshowViaPill();
  });

  it("does not advance images when the pill is clicked", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    key(" ");
    const pill = document.querySelector(".viewer-slideshow-pill");
    pill.click();
    pill.querySelector(".viewer-slideshow-pill-order").click();
    await tick();
    // The image did not advance — the engine (not the click) drives the index.
    expect(document.querySelector(".viewer-counter").textContent).toBe("1 / 3");

    exitSlideshowViaPill();
  });
});

describe("Theme quick-cycle", () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="app"></div>';
    open.mockClear();
    open.mockResolvedValue(["/photos/a.jpg"]);
    invoke.mockClear();
    invoke.mockImplementation(async (name, args) => {
      if (name === "get_settings") return {};
      if (name === "get_startup_paths") return [];
      if (name === "save_settings") return undefined;
      if (name === "ensure_thumbnail") return { path: `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}` };
      if (name === "get_cache_info") return { thumbnails: { bytes: 0, files: 0 } };
      if (name === "clear_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "cleanup_cache") return { removedBytes: 0, removedFiles: 0 };
      if (name === "open_images") return [
        { path: "/photos/a.jpg", name: "a.jpg" },
        { path: "/photos/b.jpg", name: "b.jpg" },
        { path: "/photos/c.jpg", name: "c.jpg" },
      ];
      if (name === "scan_folder") return [];
      throw new Error(`unexpected command ${name}`);
    });
    document.documentElement.removeAttribute("data-theme");
  });

  it("cycles the theme from the landing button, persists and applies it", async () => {
    await bootstrap();
    expect(document.querySelector(".landing")).toBeTruthy();
    expect(document.documentElement.getAttribute("data-theme")).toBe("system");

    document.querySelector(".landing-theme").click();
    await tick();

    // system → light
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.querySelector(".landing-theme").innerHTML).toContain('data-icon="light"');
    expect(document.querySelector(".landing-theme").getAttribute("title")).toBe("Theme: Light — click to switch to Dark");

    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved.length).toBeGreaterThan(0);
    expect(saved[saved.length - 1][1].settings.theme).toBe("light");
  });

  it("cycles the theme from the viewer footer and updates the button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    expect(document.querySelector(".viewer-theme").innerHTML).toContain('data-icon="system"');

    document.querySelector(".viewer-theme").click();
    await tick();

    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    expect(document.querySelector(".viewer-theme").innerHTML).toContain('data-icon="light"');

    document.querySelector(".viewer-theme").click();
    await tick();

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.querySelector(".viewer-theme").innerHTML).toContain('data-icon="dark"');

    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved[saved.length - 1][1].settings.theme).toBe("dark");
  });

  it("reflects a theme change made through the settings modal on the footer button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    document.querySelector(".viewer-settings").click();
    await tick();
    const modal = document.querySelector(".settings-modal");
    modal.querySelector('input[name="theme"][value="dark"]').click();
    modal.querySelector('.settings-modal-footer [data-action="apply"]').click();
    await tick();

    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.querySelector(".viewer-theme").innerHTML).toContain('data-icon="dark"');

    const saved = invoke.mock.calls.filter(([name]) => name === "save_settings");
    expect(saved[saved.length - 1][1].settings.theme).toBe("dark");

    // Close the modal so later tests are not affected.
    document.querySelector(".settings-modal").querySelector('.settings-modal-footer [data-action="cancel"]').click();
    await tick();
  });
});

describe("Custom title bar (frameless chrome)", () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<div id="shell"><header class="titlebar" role="banner" aria-label="Window title bar"></header><div id="app"></div></div>';
    const calls = __getWindowCalls();
    calls.setFullscreen.length = 0;
    calls.isFullscreen = false;
    calls.minimize = 0;
    calls.toggleMaximize = 0;
    calls.startDragging = 0;
    calls.isMaximized = false;
    invoke.mockClear();
    invoke.mockImplementation(async (name) => {
      if (name === "get_settings") return {};
      if (name === "get_startup_paths") return [];
      throw new Error(`unexpected command ${name}`);
    });
  });

  it("creates the title bar with the app icon, name and controls after bootstrap", async () => {
    await bootstrap();
    const bar = document.querySelector(".titlebar");
    expect(bar).not.toBeNull();
    expect(bar?.querySelector('[data-icon="app-icon"]')).not.toBeNull();
    expect(bar?.querySelector(".titlebar-name")?.textContent).toBe("PicTrain");
    expect(bar?.querySelector(".titlebar-minimize")).not.toBeNull();
    expect(bar?.querySelector(".titlebar-maximize")).not.toBeNull();
    expect(bar?.querySelector(".titlebar-close")).not.toBeNull();
    // the shell starts in window mode (bar visible, corners on)
    expect(document.getElementById("shell")?.classList.contains("window-fullscreen")).toBe(false);
  });

  it("hides the title bar and corners in fullscreen, shows them again on exit", async () => {
    await bootstrap();
    const shell = document.getElementById("shell");
    // landing fullscreen toggle drives the title bar sync
    document.querySelector(".landing-fullscreen")?.click();
    await tick();
    expect(shell.classList.contains("window-fullscreen")).toBe(true);
    document.querySelector(".landing-fullscreen")?.click();
    await tick();
    expect(shell.classList.contains("window-fullscreen")).toBe(false);
  });

  it("wires the minimize and close buttons to the window API", async () => {
    await bootstrap();
    document.querySelector(".titlebar-minimize")?.click();
    await tick();
    document.querySelector(".titlebar-close")?.click();
    await tick();
    const calls = __getWindowCalls();
    expect(calls.minimize).toBe(1);
    expect(calls.close).toBe(true); // shared flag with the quit shortcut
  });

  it("starts a window drag from the bar (not buttons) and toggles maximize on double-click", async () => {
    await bootstrap();
    const calls = __getWindowCalls();
    const bar = document.querySelector(".titlebar");
    // a left-button drag over the brand area starts the native window drag
    bar?.querySelector(".titlebar-brand")?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    await tick();
    expect(calls.startDragging).toBe(1);
    // double-click on the bar toggles maximize and refreshes the button state
    bar?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await tick();
    expect(calls.toggleMaximize).toBe(1);
    const maxBtn = bar?.querySelector(".titlebar-maximize");
    expect(maxBtn?.innerHTML).toContain('data-icon="window-restore"');
    expect(maxBtn?.getAttribute("aria-pressed")).toBe("true");
  });
});
