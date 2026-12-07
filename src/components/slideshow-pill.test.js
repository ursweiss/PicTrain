import { describe, it, expect, beforeEach, vi } from "vitest";
import { createSlideshowPill } from "./slideshow-pill.js";

describe("createSlideshowPill", () => {
  let root;

  beforeEach(() => {
    document.body.innerHTML = '<div class="viewer"></div>';
    root = document.querySelector(".viewer");
  });

  it("throws when the root is missing", () => {
    expect(() => createSlideshowPill(null)).toThrow(/Missing viewer root/);
  });

  it("builds the pill with play/pause, order, repeat and exit buttons", () => {
    createSlideshowPill(root);
    const pill = root.querySelector(".viewer-slideshow-pill");
    expect(pill).toBeTruthy();
    expect(pill.getAttribute("role")).toBe("toolbar");
    expect(pill.querySelector(".viewer-slideshow-pill-play")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-order")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-repeat")).toBeTruthy();
    expect(pill.querySelector(".viewer-slideshow-pill-exit")).toBeTruthy();
  });

  it("wires the play/pause button", () => {
    const onTogglePlay = vi.fn();
    createSlideshowPill(root, { onTogglePlay });
    root.querySelector(".viewer-slideshow-pill-play").click();
    expect(onTogglePlay).toHaveBeenCalledTimes(1);
  });

  it("wires the order toggle", () => {
    const onToggleOrder = vi.fn();
    createSlideshowPill(root, { onToggleOrder });
    root.querySelector(".viewer-slideshow-pill-order").click();
    expect(onToggleOrder).toHaveBeenCalledTimes(1);
  });

  it("wires the repeat toggle", () => {
    const onToggleRepeat = vi.fn();
    createSlideshowPill(root, { onToggleRepeat });
    root.querySelector(".viewer-slideshow-pill-repeat").click();
    expect(onToggleRepeat).toHaveBeenCalledTimes(1);
  });

  it("renders the transition menu trigger and items", () => {
    createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    expect(btn).toBeTruthy();
    expect(btn.querySelector(".viewer-slideshow-pill-transition-label").textContent).toBe("Simple");
    expect(btn.getAttribute("aria-haspopup")).toBe("menu");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    expect(btn.innerHTML).toContain('data-icon="chevron-up"');

    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");
    expect(menu).toBeTruthy();
    expect(menu.hidden).toBe(true);
    expect(menu.getAttribute("role")).toBe("menu");
    const items = [...menu.querySelectorAll(".viewer-slideshow-pill-transition-item")];
    expect(items.map((i) => i.dataset.value)).toEqual(["simple", "fade", "slide"]);
  });

  it("opens the menu on trigger click and selects a transition", () => {
    const onSelectTransition = vi.fn();
    createSlideshowPill(root, { onSelectTransition });
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    expect(menu.hidden).toBe(false);
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    // The current item is focused and checked.
    expect(document.activeElement).toBe(menu.querySelector('[data-value="simple"]'));
    expect(menu.querySelector('[data-value="simple"]').getAttribute("aria-checked")).toBe("true");

    menu.querySelector('[data-value="fade"]').click();
    expect(onSelectTransition).toHaveBeenCalledTimes(1);
    expect(onSelectTransition).toHaveBeenCalledWith("fade");
    // The menu closes on selection.
    expect(menu.hidden).toBe(true);
  });

  it("toggles the menu closed via the trigger", () => {
    createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    expect(menu.hidden).toBe(false);
    btn.click();
    expect(menu.hidden).toBe(true);
  });

  it("closes the menu on Escape and returns focus to the trigger", () => {
    createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    expect(menu.hidden).toBe(false);
    const item = menu.querySelector('[data-value="fade"]');
    item.focus();
    item.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(btn);
  });

  it("closes the menu on outside pointerdown", () => {
    createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    expect(menu.hidden).toBe(false);
    document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(menu.hidden).toBe(true);
  });

  it("closes the menu on Tab (focus leaves)", () => {
    createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    menu.querySelector('[data-value="slide"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
    expect(menu.hidden).toBe(true);
  });

  it("navigates the menu with arrow keys and selects with Enter", () => {
    const onSelectTransition = vi.fn();
    createSlideshowPill(root, { onSelectTransition });
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");

    btn.click();
    const items = [...menu.querySelectorAll(".viewer-slideshow-pill-transition-item")];
    // ArrowDown from the current item (simple) → fade.
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items[1]);
    // ArrowUp wraps back to the last item (slide).
    items[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(items[0]);
    // Enter selects the focused item (simple).
    items[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(onSelectTransition).toHaveBeenCalledWith("simple");
  });

  it("reflects the transition on the trigger label and menu checked state", () => {
    const pill = createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-transition");
    const menu = root.querySelector(".viewer-slideshow-pill-transition-menu");
    const items = [...menu.querySelectorAll(".viewer-slideshow-pill-transition-item")];

    pill.setState({ transition: "fade" });
    expect(btn.querySelector(".viewer-slideshow-pill-transition-label").textContent).toBe("Fade");
    expect(btn.getAttribute("aria-label")).toContain("Fade");
    expect(menu.querySelector('[data-value="fade"]').getAttribute("aria-checked")).toBe("true");
    expect(menu.querySelector('[data-value="simple"]').getAttribute("aria-checked")).toBe("false");

    pill.setState({ transition: "slide" });
    expect(btn.querySelector(".viewer-slideshow-pill-transition-label").textContent).toBe("Slide");
    expect(menu.querySelector('[data-value="slide"]').getAttribute("aria-checked")).toBe("true");

    // Unknown values fall back to the Simple label and checked state.
    pill.setState({ transition: "bogus" });
    expect(btn.querySelector(".viewer-slideshow-pill-transition-label").textContent).toBe("Simple");
    expect(menu.querySelector('[data-value="simple"]').getAttribute("aria-checked")).toBe("true");
    expect(items.length).toBe(3);
  });

  it("wires the exit button", () => {
    const onExit = vi.fn();
    createSlideshowPill(root, { onExit });
    root.querySelector(".viewer-slideshow-pill-exit").click();
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it("reflects the playing state on the play button", () => {
    const pill = createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-play");

    pill.setState({ playing: true, order: "sequential", repeat: "once" });
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.classList.contains("active")).toBe(true);
    expect(btn.getAttribute("aria-label")).toBe("Pause slideshow");

    pill.setState({ playing: false, order: "sequential", repeat: "once" });
    expect(btn.getAttribute("aria-pressed")).toBe("false");
    expect(btn.classList.contains("active")).toBe(false);
    expect(btn.getAttribute("aria-label")).toBe("Play slideshow");
  });

  it("renders the play and exit buttons as SVG icons", () => {
    const pill = createSlideshowPill(root);
    expect(root.querySelector(".viewer-slideshow-pill-play").innerHTML).toContain('data-icon="play"');
    expect(root.querySelector(".viewer-slideshow-pill-exit").innerHTML).toContain('data-icon="close"');
    pill.destroy();
  });

  it("reflects the playing state on the play button icon", () => {
    const pill = createSlideshowPill(root);
    const btn = root.querySelector(".viewer-slideshow-pill-play");
    pill.setState({ playing: true });
    expect(btn.innerHTML).toContain('data-icon="pause"');
    pill.setState({ playing: false });
    expect(btn.innerHTML).toContain('data-icon="play"');
    pill.destroy();
  });

  it("reflects the order and repeat labels", () => {
    const pill = createSlideshowPill(root);
    const orderBtn = root.querySelector(".viewer-slideshow-pill-order");
    const repeatBtn = root.querySelector(".viewer-slideshow-pill-repeat");

    pill.setState({ playing: false, order: "random", repeat: "endless" });
    expect(orderBtn.textContent).toBe("Random");
    expect(repeatBtn.textContent).toBe("Endless");
    expect(orderBtn.getAttribute("aria-label")).toContain("Random");
    expect(repeatBtn.getAttribute("aria-label")).toContain("Endless");

    pill.setState({ playing: false, order: "sequential", repeat: "once" });
    expect(orderBtn.textContent).toBe("Sequential");
    expect(repeatBtn.textContent).toBe("Once");
  });

  it("removes the pill on destroy", () => {
    const pill = createSlideshowPill(root);
    pill.destroy();
    expect(root.querySelector(".viewer-slideshow-pill")).toBeNull();
  });
});
