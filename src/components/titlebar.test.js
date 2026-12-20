import { describe, it, expect, beforeEach } from "vitest";
import { titlebarMarkup, createTitlebar } from "./titlebar.js";

const SHELL = '<div id="shell"><header class="titlebar"></header><div id="app"></div></div>';

function shell() {
  document.body.innerHTML = SHELL;
  return document.getElementById("shell");
}

describe("titlebarMarkup", () => {
  it("renders the brand and three window controls", () => {
    document.body.innerHTML = SHELL;
    const bar = document.querySelector(".titlebar");
    bar.innerHTML = titlebarMarkup();
    // brand: the golden-honey app icon + name (the baked asset is inlined)
    expect(bar.querySelector("[data-icon=\"app-icon\"]")).not.toBeNull();
    expect(bar.querySelector(".titlebar-name").textContent).toBe("PicTrain");
    // controls: minimize / maximize / close, in order
    const buttons = [...bar.querySelectorAll(".titlebar-controls .titlebar-btn")];
    expect(buttons.map((b) => b.className.match(/titlebar-(\w+)$/)[1])).toEqual([
      "minimize",
      "maximize",
      "close",
    ]);
    expect(bar.querySelector(".titlebar-minimize").getAttribute("aria-label")).toBe("Minimize window");
    expect(bar.querySelector(".titlebar-maximize").getAttribute("aria-label")).toBe("Maximize window");
    expect(bar.querySelector(".titlebar-close").getAttribute("aria-label")).toBe("Close window");
  });

  it("starts the maximize button in 'maximize' state (icon + label)", () => {
    document.body.innerHTML = SHELL;
    const bar = document.querySelector(".titlebar");
    bar.innerHTML = titlebarMarkup();
    expect(bar.querySelector(".titlebar-maximize").innerHTML).toContain('data-icon="window-maximize"');
  });

  it("names the primary modifier in the close tooltip per platform (PT-38)", () => {
    document.body.innerHTML = SHELL;
    const bar = document.querySelector(".titlebar");
    // Default (no platform): the non-macOS naming — Ctrl.
    bar.innerHTML = titlebarMarkup();
    expect(bar.querySelector(".titlebar-close").getAttribute("title")).toBe("Close (Ctrl+Q)");
    // macOS: Cmd.
    bar.innerHTML = titlebarMarkup("macos");
    expect(bar.querySelector(".titlebar-close").getAttribute("title")).toBe("Close (Cmd+Q)");
  });
});

describe("createTitlebar wiring", () => {
  let s;
  beforeEach(() => {
    s = shell();
  });

  it("invokes the injected callbacks on clicks, never on button drag-region events", () => {
    const calls = [];
    createTitlebar(s, {
      onMinimize: () => calls.push("minimize"),
      onToggleMaximize: () => calls.push("toggle-maximize"),
      onClose: () => calls.push("close"),
    });
    const bar = s.querySelector(".titlebar");
    bar.querySelector(".titlebar-minimize").click();
    bar.querySelector(".titlebar-close").click();
    bar.querySelector(".titlebar-maximize").click();
    expect(calls).toEqual(["minimize", "close", "toggle-maximize"]);
  });

  it("starts a window drag on mousedown over the bar — but never from buttons", () => {
    let drags = 0;
    createTitlebar(s, { onDragStart: () => (drags += 1) });
    const bar = s.querySelector(".titlebar");
    // left-button mousedown on the brand area (not a button) starts a drag
    bar.querySelector(".titlebar-brand").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    expect(drags).toBe(1);
    // mousedown on a button must NOT start a drag (it is for the click)
    bar.querySelector(".titlebar-maximize").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    expect(drags).toBe(1);
  });

  it("double-click on the bar toggles maximize (drag region), never from a button", () => {
    let toggles = 0;
    createTitlebar(s, { onToggleMaximize: () => (toggles += 1) });
    const bar = s.querySelector(".titlebar");
    bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(toggles).toBe(1);
    bar.querySelector(".titlebar-maximize").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(toggles).toBe(1); // button double-click is a click-only region
  });
});

describe("titlebar state API", () => {
  beforeEach(() => {
    document.body.innerHTML = SHELL;
  });

  it("setFullscreen toggles the window-fullscreen class on #shell (bar hides, corners go square)", () => {
    const s = document.getElementById("shell");
    const bar = createTitlebar(s, {});
    expect(s.classList.contains("window-fullscreen")).toBe(false);
    bar.setFullscreen(true);
    expect(s.classList.contains("window-fullscreen")).toBe(true);
    bar.setFullscreen(false);
    expect(s.classList.contains("window-fullscreen")).toBe(false);
  });

  it("setMaximized swaps the toggle icon and aria state", () => {
    const s = document.getElementById("shell");
    const bar = createTitlebar(s, {});
    const btn = s.querySelector(".titlebar-maximize");
    bar.setMaximized(true);
    expect(btn.innerHTML).toContain('data-icon="window-restore"');
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.getAttribute("aria-label")).toBe("Restore window");
    bar.setMaximized(false);
    expect(btn.innerHTML).toContain('data-icon="window-maximize"');
    expect(btn.getAttribute("aria-pressed")).toBe("false");
  });

  it("destroy removes listeners, the class and the markup", () => {
    const s = document.getElementById("shell");
    let calls = 0;
    const bar = createTitlebar(s, { onMinimize: () => (calls += 1) });
    bar.setFullscreen(true);
    bar.destroy();
    expect(s.classList.contains("window-fullscreen")).toBe(false);
    s.querySelector(".titlebar-minimize")?.click();
    expect(calls).toBe(0); // no listeners left — and the button is gone anyway
  });
});
