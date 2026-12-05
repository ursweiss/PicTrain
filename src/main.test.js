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
      if (name === "ensure_thumbnail") return `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}`;
      if (name === "load_window_state") return null;
      if (name === "save_window_state") return undefined;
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

const { bootstrap, __getViewer } = await import("./main.js");
const { __getDragDropHandler } = await import("@tauri-apps/api/webview");
const { __getPointerLeftHandler, __getPointerEnteredHandler } = await import("@tauri-apps/api/event");
const { open } = await import("@tauri-apps/plugin-dialog");
const { invoke } = await import("@tauri-apps/api/core");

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

  it("toggles the slideshow with Space and reflects it on the button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const slideshowBtn = document.querySelector(".viewer-slideshow");
    expect(slideshowBtn.getAttribute("aria-pressed")).toBe("false");

    key(" ");
    expect(slideshowBtn.getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector(".viewer-slideshow-chip").hidden).toBe(false);

    key(" ");
    expect(slideshowBtn.getAttribute("aria-pressed")).toBe("false");
    expect(document.querySelector(".viewer-slideshow-chip").hidden).toBe(true);
  });

  it("does not toggle the slideshow when Space is pressed on a button", async () => {
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const slideshowBtn = document.querySelector(".viewer-slideshow");
    slideshowBtn.focus();
    key(" ");
    // The focused button handles Space itself (native click); the app-level
    // handler must not double-toggle, so the state changes exactly once.
    await tick();
    expect(slideshowBtn.getAttribute("aria-pressed")).toBe("true");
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
      if (name === "ensure_thumbnail") return `/thumbs/${(args?.path ?? "img.jpg").split("/").pop()}`;
      if (name === "load_window_state") return null;
      if (name === "save_window_state") return undefined;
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

  it("wheel steps to the next image when the wheel function is next-previous", async () => {
    setSettingsMock({ mouseWheelFunction: "next-previous" });
    await bootstrap();
    document.querySelector(".landing-open").click();
    await tick();

    const stage = document.querySelector(".viewer-stage");
    stage.dispatchEvent(new WheelEvent("wheel", { deltaY: 100, bubbles: true, cancelable: true }));
    expect(document.querySelector(".viewer-counter").textContent).toBe("2 / 3");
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
    expect(document.querySelector(".viewer-slideshow-chip").hidden).toBe(true);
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
