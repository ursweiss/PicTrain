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

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => ["/photos/a.jpg"]),
}));

const { bootstrap } = await import("./main.js");
const { __getDragDropHandler } = await import("@tauri-apps/api/webview");
const { open } = await import("@tauri-apps/plugin-dialog");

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
