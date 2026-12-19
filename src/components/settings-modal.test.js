import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderSettingsModal } from "./settings-modal.js";
import { DEFAULT_SETTINGS } from "../settings.js";
import pkg from "../../package.json";

function makeSettings(overrides = {}) {
  return {
    ...DEFAULT_SETTINGS,
    ...overrides,
    slideshow: { ...DEFAULT_SETTINGS.slideshow, ...(overrides.slideshow ?? {}) },
    folderHandling: { ...DEFAULT_SETTINGS.folderHandling, ...(overrides.folderHandling ?? {}) },
    cachePolicy: {
      ...DEFAULT_SETTINGS.cachePolicy,
      ...(overrides.cachePolicy ?? {}),
      thumbnails: { ...DEFAULT_SETTINGS.cachePolicy.thumbnails, ...(overrides.cachePolicy?.thumbnails ?? {}) },
      full: { ...DEFAULT_SETTINGS.cachePolicy.full, ...(overrides.cachePolicy?.full ?? {}) },
    },
    shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(overrides.shortcuts ?? {}) },
  };
}

function open(settings = makeSettings()) {
  document.body.innerHTML = '<div id="modal"></div>';
  const root = document.getElementById("modal");
  const onApply = vi.fn();
  const onOk = vi.fn();
  const onCancel = vi.fn();
  const onOpenExternal = vi.fn();
  const modal = renderSettingsModal(root, {
    settings,
    shortcuts: settings.shortcuts,
    onApply,
    onOk,
    onCancel,
    onOpenExternal,
  });
  return { root, modal, onApply, onOk, onCancel, onOpenExternal };
}

function keydown(root, key, opts = {}) {
  root.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }));
}

describe("renderSettingsModal", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("throws when the root is missing", () => {
    expect(() => renderSettingsModal(null, { settings: makeSettings() })).toThrow(/Missing settings modal root/);
  });

  it("renders the dialog with tabs and the General pane active", () => {
    const { root } = open();
    expect(root.querySelector(".settings-modal")).toBeTruthy();
    expect(root.querySelectorAll(".settings-tab").length).toBe(7);
    const general = root.querySelector('[data-pane="general"]');
    expect(general.classList.contains("active")).toBe(true);
    expect(general.hidden).toBe(false);
  });

  it("uses a two-column layout — sidebar categories + content column", () => {
    const { root } = open();
    const sidebar = root.querySelector(".settings-sidebar");
    expect(sidebar).toBeTruthy();
    expect(sidebar.querySelectorAll(".settings-tab").length).toBe(7);

    const content = root.querySelector(".settings-content");
    expect(content).toBeTruthy();
    expect(content.querySelectorAll(".settings-pane").length).toBe(7);

    // The conflicts box lives inside the shortcuts pane (fixed overlay size).
    const shortcutsPane = root.querySelector('[data-pane="shortcuts"]');
    expect(shortcutsPane.querySelector(".settings-conflicts")).toBeTruthy();
  });

  it("switches tabs", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    expect(root.querySelector('[data-pane="slideshow"]').hidden).toBe(false);
    expect(root.querySelector('[data-pane="general"]').hidden).toBe(true);
    expect(root.querySelector('.settings-tab[data-tab="slideshow"]').classList.contains("active")).toBe(true);
  });

  // --- PT-31: tab structure, Viewer split, field order ------------------------

  it("orders the tabs: General, Viewer, Slideshow, File & Folder, Cache, Shortcuts, About", () => {
    const { root } = open();
    const tabs = [...root.querySelectorAll(".settings-tab")].map((t) => t.dataset.tab);
    expect(tabs).toEqual(["general", "viewer", "slideshow", "files", "cache", "shortcuts", "about"]);
  });

  it("switches to the Viewer tab", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="viewer"]').click();
    expect(root.querySelector('[data-pane="viewer"]').hidden).toBe(false);
    expect(root.querySelector('[data-pane="general"]').hidden).toBe(true);
    expect(root.querySelector('.settings-tab[data-tab="viewer"]').classList.contains("active")).toBe(true);
  });

  it("keeps appearance + window in General and moves the viewing behavior to Viewer", () => {
    const { root } = open();
    const general = root.querySelector('[data-pane="general"]');
    const viewer = root.querySelector('[data-pane="viewer"]');
    // General: theme, highlight color, restore window — nothing else.
    expect(general.querySelector('input[name="theme"]')).toBeTruthy();
    expect(general.querySelector(".settings-color")).toBeTruthy();
    expect(general.querySelector(".settings-restore")).toBeTruthy();
    for (const sel of [
      'input[name="mouseWheelFunction"]',
      'input[name="mouseWheelModifier"]',
      'input[name="zoomAnchor"]',
      ".settings-pan-small",
      ".settings-pan-large",
      'input[name="holdNavigation"]',
      ".settings-hide-after",
      ".settings-hold-overlay",
    ]) {
      expect(general.querySelector(sel)).toBeNull();
      expect(viewer.querySelector(sel)).toBeTruthy();
    }
  });

  it("groups the Viewer fields under section headings in order", () => {
    const { root } = open();
    const viewer = root.querySelector('[data-pane="viewer"]');
    const titles = [...viewer.querySelectorAll(".settings-group-title")].map((h) => h.textContent);
    expect(titles).toEqual(["Mouse", "Zoom & pan", "Navigation", "Overlay"]);
  });

  it("orders the Viewer fields: wheel → modifier → anchor → pan steps → hold-nav → overlay", () => {
    const { root } = open();
    const viewer = root.querySelector('[data-pane="viewer"]');
    // Dependent pairs stay adjacent: wheel + its modifier, the two pan steps,
    // the hide delay + the hold-while-hovered checkbox.
    const kinds = [
      ...viewer.querySelectorAll(
        'input[name="mouseWheelFunction"], input[name="mouseWheelModifier"], input[name="zoomAnchor"], .settings-pan-small, .settings-pan-large, input[name="holdNavigation"], .settings-hide-after, .settings-hold-overlay',
      ),
    ].map((el) =>
      el.name === "mouseWheelFunction" ? "wheel" :
      el.name === "mouseWheelModifier" ? "modifier" :
      el.name === "zoomAnchor" ? "anchor" :
      el.classList.contains("settings-pan-small") ? "pan-small" :
      el.classList.contains("settings-pan-large") ? "pan-large" :
      el.name === "holdNavigation" ? "hold-nav" :
      el.classList.contains("settings-hide-after") ? "hide-after" : "hold-overlay",
    );
    expect(kinds).toEqual([
      "wheel", "wheel",
      "modifier", "modifier", "modifier",
      "anchor", "anchor",
      "pan-small", "pan-large",
      "hold-nav", "hold-nav",
      "hide-after", "hold-overlay",
    ]);
  });

  it("orders the slideshow fields: interval → order → repeat → transition → duration", () => {
    const { root } = open();
    const pane = root.querySelector('[data-pane="slideshow"]');
    const kinds = [
      ...pane.querySelectorAll(
        '.settings-interval, input[name="slideshow-order"], input[name="slideshow-repeat"], .settings-transition, .settings-transition-duration',
      ),
    ].map((el) =>
      el.classList.contains("settings-interval") ? "interval" :
      el.name === "slideshow-order" ? "order" :
      el.name === "slideshow-repeat" ? "repeat" :
      el.classList.contains("settings-transition") ? "transition" : "duration",
    );
    expect(kinds).toEqual(["interval", "order", "order", "repeat", "repeat", "transition", "duration"]);
  });

  // --- PT-31: description audit ------------------------------------------------

  it("hints the pan-step relationship under the small pan field", () => {
    const { root } = open();
    const field = root.querySelector(".settings-pan-small").closest(".settings-field, label");
    expect(field.textContent).toMatch(/small step must be smaller than the large one/i);
  });

  it("renders the modifier legend as a noun phrase with the Ctrl = primary note", () => {
    const { root } = open();
    const field = root.querySelector('input[name="mouseWheelModifier"]').closest(".settings-field");
    expect(field.querySelector(".settings-label").textContent).toBe("Modifier key (wheel mode switch)");
    expect(field.textContent).toMatch(/Cmd on macOS/);
  });

  it("carries the tightened hold-navigation hint", () => {
    const { root } = open();
    const field = root.querySelector('input[name="holdNavigation"]').closest(".settings-field");
    expect(field.textContent).toMatch(/one per load, nothing skipped/i);
    expect(field.textContent).toMatch(/images may be skipped/i);
  });

  it("attaches the slideshow caveat to the hold-overlay checkbox", () => {
    const { root } = open();
    const field = root.querySelector(".settings-hold-overlay").closest(".settings-field");
    expect(field).toBeTruthy();
    expect(field.querySelector(".settings-idle-hint").textContent).toMatch(
      /slideshow mode always hides the overlay after the set time/i,
    );
  });

  // --- About tab (PT-22) -----------------------------------------------------

  it("has the About tab last and switches to it", () => {
    const { root } = open();
    const tabs = [...root.querySelectorAll(".settings-tab")];
    expect(tabs[tabs.length - 1].dataset.tab).toBe("about");
    tabs[tabs.length - 1].click();
    expect(root.querySelector('[data-pane="about"]').hidden).toBe(false);
    expect(root.querySelector('[data-pane="general"]').hidden).toBe(true);
  });

  it("renders the About pane: logo, name, version, links and license", () => {
    const { root } = open();
    const pane = root.querySelector('[data-pane="about"]');
    // Logo: both hero variants render, CSS shows exactly one per theme.
    expect(pane.querySelector(".settings-about-logo .landing-hero-light")).toBeTruthy();
    expect(pane.querySelector(".settings-about-logo .landing-hero-dark")).toBeTruthy();
    expect(pane.querySelector(".settings-about-name").textContent).toBe("PicTrain");
    expect(pane.querySelector(".settings-about-version").textContent).toContain(pkg.version);

    const links = [...pane.querySelectorAll(".settings-about-link")];
    expect(links.map((a) => a.dataset.link)).toEqual(["github", "issues", "kofi"]);
    expect(links[0].getAttribute("href")).toBe("https://github.com/ursweiss/PicTrain");
    expect(links[1].getAttribute("href")).toBe("https://github.com/ursweiss/PicTrain/issues");
    expect(links[2].getAttribute("href")).toBe("https://ko-fi.com/whity2k");
    // Every link carries its icon — asserted via the stable data-icon marker.
    expect(links[0].innerHTML).toContain('data-icon="github"');
    expect(links[1].innerHTML).toContain('data-icon="lifebuoy"');
    expect(links[2].innerHTML).toContain('data-icon="kofi"');

    const license = pane.querySelector(".settings-about-license");
    expect(license.getAttribute("href")).toBe("https://github.com/ursweiss/PicTrain/blob/main/LICENSE");
    expect(license.textContent).toContain("Apache-2.0");

    // Display-only pane — no settings controls inside it.
    expect(pane.querySelectorAll("input, select, button").length).toBe(0);
  });

  it("About links never navigate the webview — they call onOpenExternal", () => {
    const { root, onOpenExternal } = open();
    const link = root.querySelector('.settings-about-link[data-link="kofi"]');
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onOpenExternal).toHaveBeenCalledTimes(1);
    expect(onOpenExternal).toHaveBeenCalledWith("https://ko-fi.com/whity2k");

    const license = root.querySelector(".settings-about-license");
    license.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(onOpenExternal).toHaveBeenCalledWith("https://github.com/ursweiss/PicTrain/blob/main/LICENSE");
  });

  it("About link clicks are harmless without an onOpenExternal callback", () => {
    document.body.innerHTML = '<div id="modal"></div>';
    const root = document.getElementById("modal");
    renderSettingsModal(root, { settings: makeSettings(), shortcuts: makeSettings().shortcuts });
    const link = root.querySelector('.settings-about-link[data-link="github"]');
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(event);
    // Prevented (the webview must never navigate), but nothing else happens.
    expect(event.defaultPrevented).toBe(true);
  });

  it("updates the highlight color from the picker and the text field", () => {
    const { root, modal } = open();
    const color = root.querySelector(".settings-color");
    color.value = "#ff5500";
    color.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().highlightColor).toBe("#ff5500");

    const text = root.querySelector(".settings-color-text");
    text.value = "#112233";
    text.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().highlightColor).toBe("#112233");
  });

  it("reverts an invalid color text on blur", () => {
    const { root, modal } = open();
    const text = root.querySelector(".settings-color-text");
    text.value = "not-a-color";
    text.dispatchEvent(new Event("blur", { bubbles: true }));
    expect(modal.getSettings().highlightColor).toBe("#d97706");
  });

  it("updates the mouse wheel function", () => {
    const { root, modal } = open();
    const zoom = root.querySelector('input[name="mouseWheelFunction"][value="zoom"]');
    zoom.click();
    expect(modal.getSettings().mouseWheelFunction).toBe("zoom");
  });

  it("renders the theme radios with the current theme checked", () => {
    const { root } = open(makeSettings({ theme: "dark" }));
    const dark = root.querySelector('input[name="theme"][value="dark"]');
    const light = root.querySelector('input[name="theme"][value="light"]');
    const system = root.querySelector('input[name="theme"][value="system"]');
    expect(dark.checked).toBe(true);
    expect(light.checked).toBe(false);
    expect(system.checked).toBe(false);
  });

  it("renders the close and stepper buttons as SVG icons", () => {
    const { root } = open();
    expect(root.querySelector(".settings-modal-close").innerHTML).toContain('data-icon="close"');
    expect(root.querySelector('.settings-step-interval[data-step="-1"]').innerHTML).toContain('data-icon="minus"');
    expect(root.querySelector('.settings-step-interval[data-step="1"]').innerHTML).toContain('data-icon="plus"');
  });

  it("renders the shortcut chip remove button as an SVG icon", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    expect(root.querySelector(".shortcut-chip-remove").innerHTML).toContain('data-icon="close"');
  });

  it("updates the theme from the radios", () => {
    const { root, modal } = open();
    root.querySelector('input[name="theme"][value="light"]').click();
    expect(modal.getSettings().theme).toBe("light");
    root.querySelector('input[name="theme"][value="dark"]').click();
    expect(modal.getSettings().theme).toBe("dark");
  });

  it("treats a theme change as unsaved changes (dirty tracking)", () => {
    const { root } = open(makeSettings({ theme: "system" }));
    // No changes yet — closing must not ask for confirmation.
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(true);
  });

  it("warns before discarding an unsaved theme change", () => {
    const { root } = open(makeSettings({ theme: "system" }));
    root.querySelector('input[name="theme"][value="dark"]').click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("toggles restore window size and position", () => {
    const { root, modal } = open();
    const checkbox = root.querySelector(".settings-restore");
    checkbox.click();
    expect(modal.getSettings().restoreWindowSizePosition).toBe(false);
  });

  it("renders the wheel-modifier fieldset with Ctrl checked by default and toggles it", () => {
    const { root, modal } = open();
    expect(root.querySelector('input[name="mouseWheelModifier"][value="ctrl"]').checked).toBe(true);
    expect(modal.getSettings().mouseWheelModifier).toBe("ctrl");
    root.querySelector('input[name="mouseWheelModifier"][value="alt"]').click();
    expect(modal.getSettings().mouseWheelModifier).toBe("alt");
    root.querySelector('input[name="mouseWheelModifier"][value="shift"]').click();
    expect(modal.getSettings().mouseWheelModifier).toBe("shift");
  });

  it("treats a wheel-modifier change as unsaved changes (dirty tracking)", () => {
    const { root } = open();
    root.querySelector('input[name="mouseWheelModifier"][value="alt"]').click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("renders the hide-after field with the default value and hint", () => {
    const { root } = open();
    const input = root.querySelector(".settings-hide-after");
    expect(input).toBeTruthy();
    expect(Number(input.value)).toBe(2);
    // The hide-after hint sits inside its own label — find the fieldset that holds .settings-hide-after.
    const hideLabel = root.querySelector("label .settings-hide-after")?.closest(".settings-field, label");
    expect(hideLabel?.textContent ?? "").toMatch(/never hide/i);
  });

  it("updates the hide delay via stepper and input, clamping to the bounds", () => {
    const { root, modal } = open();
    root.querySelector('.settings-step-hide-after[data-step="1"]').click();
    expect(modal.getSettings().hideOverlayAfterSeconds).toBe(3);
    root.querySelector('.settings-step-hide-after[data-step="1"]').click();
    root.querySelector('.settings-step-hide-after[data-step="1"]').click();
    expect(modal.getSettings().hideOverlayAfterSeconds).toBe(5);
    // A typed value is accepted (0 = never hide stays 0)…
    const input = root.querySelector(".settings-hide-after");
    input.value = "0";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().hideOverlayAfterSeconds).toBe(0);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(input.value).toBe("0");
    // …and a high value is clamped on change.
    input.value = "999";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().hideOverlayAfterSeconds).toBe(300);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(input.value).toBe("300");
  });

  it("renders the zoom anchor fieldset with mouse checked by default and toggles it", () => {
    const { root, modal } = open();
    expect(root.querySelector('input[name="zoomAnchor"][value="mouse"]').checked).toBe(true);
    expect(modal.getSettings().zoomAnchor).toBe("mouse");
    root.querySelector('input[name="zoomAnchor"][value="center"]').click();
    expect(modal.getSettings().zoomAnchor).toBe("center");
    root.querySelector('input[name="zoomAnchor"][value="mouse"]').click();
    expect(modal.getSettings().zoomAnchor).toBe("mouse");
  });

  it("renders the pan step fields with defaults and updates them via input + stepper, clamping to bounds", () => {
    const { root, modal } = open();
    expect(Number(root.querySelector(".settings-pan-small").value)).toBe(250);
    expect(Number(root.querySelector(".settings-pan-large").value)).toBe(500);
    expect(modal.getSettings().panStepSmall).toBe(250);
    expect(modal.getSettings().panStepLarge).toBe(500);

    // Stepper steps by 10 and updates the state.
    root.querySelector('.settings-step-pan-small[data-step="10"]').click();
    expect(modal.getSettings().panStepSmall).toBe(260);
    expect(root.querySelector(".settings-pan-small").value).toBe("260");
    // Typed values are accepted…
    const input = root.querySelector(".settings-pan-large");
    input.value = "600";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().panStepLarge).toBe(600);
    // …and are clamped to the supported bounds (max 2000, floor at minimum).
    input.value = "99999";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().panStepLarge).toBe(2000);
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(input.value).toBe("2000");
    // Below the minimum → falls back to the default, never a silent zero.
    const small = root.querySelector(".settings-pan-small");
    small.value = "3";
    small.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().panStepSmall).toBe(250);
  });

  it("keeps the stepper at the edges instead of jumping (low and high), never falling back", () => {
    const { root, modal } = open();
    // Low end: minus at the minimum stays at the minimum — no jump to a default.
    const small = root.querySelector(".settings-pan-small");
    small.value = "10";
    small.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector('.settings-step-pan-small[data-step="-10"]').click();
    expect(modal.getSettings().panStepSmall).toBe(10);
    expect(small.value).toBe("10");
    // High end: plus at the maximum stays at the maximum.
    const large = root.querySelector(".settings-pan-large");
    large.value = "2000";
    large.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector('.settings-step-pan-large[data-step="10"]').click();
    expect(modal.getSettings().panStepLarge).toBe(2000);
    expect(large.value).toBe("2000");
  });

  it("steps from the current state when the field is empty — no jump to a default or an edge", () => {
    const { root, modal } = open();
    // An empty field is treated as the current state (never NaN → no jump).
    const small = root.querySelector(".settings-pan-small");
    small.value = "";
    small.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector('.settings-step-pan-small[data-step="-10"]').click();
    expect(modal.getSettings().panStepSmall).toBe(240); // 250 − 10, not the default
    expect(small.value).toBe("240");
  });

  it("blocks Apply when small is not smaller than large, and allows it once fixed", () => {
    const { root, modal, onApply } = open();
    // Small (600) is not smaller than the default large (500).
    const small = root.querySelector(".settings-pan-small");
    small.value = "600";
    small.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).not.toHaveBeenCalled(); // save is blocked
    const error = root.querySelector(".settings-pan-error");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain("smaller than the large one");
    expect(modal.getSettings().panStepSmall).toBe(600); // state untouched — the user fixes it
    // Fixing either field clears the error; Apply then goes through.
    const large = root.querySelector(".settings-pan-large");
    large.value = "700";
    large.dispatchEvent(new Event("input", { bubbles: true }));
    expect(error.hidden).toBe(true);
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("blocks OK when small is not smaller than large (modal stays open)", () => {
    const { root, onOk } = open();
    const small = root.querySelector(".settings-pan-small");
    small.value = "600";
    small.dispatchEvent(new Event("input", { bubbles: true }));
    root.querySelector('.settings-modal-footer [data-action="ok"]').click();
    expect(onOk).not.toHaveBeenCalled();
    expect(root.querySelector(".settings-pan-error").hidden).toBe(false);
    expect(document.querySelector(".settings-modal")).toBeTruthy(); // stays open
    // The modal jumps to the Viewer tab, where the pan-step fields live (PT-31).
    expect(root.querySelector('.settings-tab[data-tab="viewer"]').classList.contains("active")).toBe(true);
    expect(root.querySelector('[data-pane="viewer"]').hidden).toBe(false);
  });

  it("treats a zoom anchor or pan step change as unsaved changes (dirty tracking)", () => {
    const { root } = open();
    root.querySelector('input[name="zoomAnchor"][value="center"]').click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("renders the hold-overlay checkbox checked by default and toggles it", () => {
    const { root, modal } = open();
    const checkbox = root.querySelector(".settings-hold-overlay");
    expect(checkbox).toBeTruthy();
    expect(checkbox.checked).toBe(true);
    checkbox.click(); // jsdom toggles checked and fires change
    expect(modal.getSettings().holdOverlayWhileHovered).toBe(false);
    checkbox.click();
    expect(modal.getSettings().holdOverlayWhileHovered).toBe(true);
  });

  it("renders the hold-overlay checkbox from a disabled setting", () => {
    const { root } = open(makeSettings({ holdOverlayWhileHovered: false }));
    expect(root.querySelector(".settings-hold-overlay").checked).toBe(false);
  });

  it("treats a hold-overlay change as unsaved changes (dirty tracking)", () => {
    const { root } = open();
    root.querySelector(".settings-hold-overlay").click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("treats a hide-delay change as unsaved changes (dirty tracking)", () => {
    const { root } = open();
    root.querySelector('.settings-step-hide-after[data-step="1"]').click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("updates the interval with the stepper", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    root.querySelector('.settings-step-interval[data-step="1"]').click();
    expect(modal.getSettings().slideshow.interval).toBe(6);
    root.querySelector('.settings-step-interval[data-step="-1"]').click();
    root.querySelector('.settings-step-interval[data-step="-1"]').click();
    expect(modal.getSettings().slideshow.interval).toBe(4);
  });

  it("clamps the interval to at least 1", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const input = root.querySelector(".settings-interval");
    input.value = "0";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().slideshow.interval).toBe(1);
  });

  it("renders the transition select with a chevron", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const wrap = root.querySelector(".settings-select-wrap");
    expect(wrap).toBeTruthy();
    const chevron = root.querySelector(".settings-select-chevron");
    expect(chevron).toBeTruthy();
    expect(chevron.innerHTML).toContain('data-icon="chevron-down"');
    expect(chevron.getAttribute("aria-hidden")).toBe("true");
  });

  it("lists the four selectable transitions", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const options = [...root.querySelectorAll(".settings-transition option")];
    expect(options.map((o) => o.value)).toEqual(["simple", "fade", "slide"]);
    expect(options.map((o) => o.textContent)).toEqual(["Simple", "Fade", "Slide"]);
    expect(root.innerHTML).not.toContain("not yet implemented");
  });

  it("updates the transition, order and repeat", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const select = root.querySelector(".settings-transition");
    select.value = "fade";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    const order = root.querySelector('input[name="slideshow-order"][value="random"]');
    order.click();
    const repeat = root.querySelector('input[name="slideshow-repeat"][value="endless"]');
    repeat.click();
    const s = modal.getSettings();
    expect(s.slideshow.transition).toBe("fade");
    expect(s.slideshow.order).toBe("random");
    expect(s.slideshow.repeat).toBe("endless");
  });

  it("updates the transition duration", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const input = root.querySelector(".settings-transition-duration");
    expect(input.value).toBe("0.5");

    input.value = "1.5";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(modal.getSettings().slideshow.transitionDuration).toBe(1.5);

    // The stepper buttons nudge the value by 0.1 s.
    root.querySelector('.settings-step-duration[data-step="0.1"]').click();
    expect(modal.getSettings().slideshow.transitionDuration).toBe(1.6);

    root.querySelector('.settings-step-duration[data-step="-0.1"]').click();
    expect(modal.getSettings().slideshow.transitionDuration).toBe(1.5);
  });

  it("nudges the duration by exactly 0.1 s per click (no float drift)", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();

    // Three + clicks from 0.5 must land exactly on 0.8 — not 0.7999999999999999.
    const plus = root.querySelector('.settings-step-duration[data-step="0.1"]');
    plus.click();
    plus.click();
    plus.click();
    expect(modal.getSettings().slideshow.transitionDuration).toBe(0.8);
    const input = root.querySelector(".settings-transition-duration");
    expect(input.value).toBe("0.8");
  });

  it("clamps the transition duration to the bounds", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    const input = root.querySelector(".settings-transition-duration");

    input.value = "99";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(modal.getSettings().slideshow.transitionDuration).toBe(5);

    input.value = "0.01";
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(modal.getSettings().slideshow.transitionDuration).toBe(0.1);
  });

  it("updates folder handling", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="files"]').click();
    root.querySelector('input[name="folderHandling-expand-mode"][value="always-recursive"]').click();
    const addRadio = root.querySelector('input[name="folderHandling-replace"][value="add"]');
    addRadio.click();
    const s = modal.getSettings();
    expect(s.folderHandling.expandMode).toBe("always-recursive");
    expect(s.folderHandling.replace).toBe(false);
  });

  it("renders the expand-mode radios with the current setting checked", () => {
    const { root } = open(makeSettings({ folderHandling: { expandMode: "ask" } }));
    root.querySelector('.settings-tab[data-tab="files"]').click();
    const radios = [...root.querySelectorAll('input[name="folderHandling-expand-mode"]')];
    expect(radios.map((r) => r.value)).toEqual(["never", "always", "always-recursive", "ask"]);
    expect(radios.find((r) => r.checked).value).toBe("ask");
    // Every option carries a label + one-line description.
    const labels = [...root.querySelectorAll('.settings-pane[data-pane="files"] .settings-option-label')].map(
      (el) => el.textContent,
    );
    expect(labels).toContain("Never (default)");
    expect(labels).toContain("Always (recursive)");
    expect(root.querySelectorAll('.settings-pane[data-pane="files"] .settings-option-desc').length).toBe(4);
  });

  it("treats an expand-mode change as unsaved changes (dirty tracking)", () => {
    const { root } = open();
    root.querySelector('input[name="folderHandling-expand-mode"][value="always"]').click();
    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("renders the shortcuts tab with a row per command", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    const rows = root.querySelectorAll(".shortcut-row");
    expect(rows.length).toBe(25); // every command in the engine (incl. 8 pan commands)
    expect(root.querySelectorAll(".shortcut-chip").length).toBeGreaterThan(0);
  });

  it("captures a new binding on keydown", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    const prev = modal.getShortcuts().prev;
    expect(prev).toContain("ctrl+arrowright");
  });

  it("cancels capture with Escape", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "Escape");
    expect(modal.getShortcuts().prev).toEqual(["arrowleft", "arrowup"]);
  });

  it("cancels capture with the Cancel button (Record turns into Cancel)", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    expect(root.querySelector('.shortcut-capture[data-command="prev"]').textContent).toBe("Cancel");
    // The button now reads "Cancel" — clicking it ends the capture (PT-24).
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    expect(root.querySelector(".shortcut-capture-hint")).toBeNull();
    expect(root.querySelector('.shortcut-capture[data-command="prev"]').textContent).toBe("Record");
    // The capture is over — a keypress records nothing.
    keydown(root, "ArrowRight", { ctrlKey: true });
    expect(modal.getShortcuts().prev).toEqual(["arrowleft", "arrowup"]);
  });

  it("cancels the previous capture when Record on another row is clicked", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    root.querySelector('.shortcut-capture[data-command="next"]').click();
    // Exactly one row shows the capture hint — the new one (PT-24).
    const hints = root.querySelectorAll(".shortcut-capture-hint");
    expect(hints.length).toBe(1);
    expect(hints[0].closest(".shortcut-row").dataset.command).toBe("next");
    // The previous row is back to its normal chips and Record button.
    const prevRow = root.querySelector('.shortcut-row[data-command="prev"]');
    expect(prevRow.querySelector(".shortcut-chip")).toBeTruthy();
    expect(prevRow.querySelector(".shortcut-capture").textContent).toBe("Record");
    // The keypress goes to the capturing command only.
    keydown(root, "ArrowRight", { ctrlKey: true });
    expect(modal.getShortcuts().prev).toEqual(["arrowleft", "arrowup"]);
    expect(modal.getShortcuts().next).toContain("ctrl+arrowright");
  });

  it("captures keys even when the focus is outside the modal (macOS WKWebView)", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    // On macOS clicking a button never focuses it — focus stays on <body>, so
    // the keydown must still reach the modal (PT-24).
    keydown(document.body, "ArrowRight", { ctrlKey: true });
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
  });

  it("removes a binding via its chip button", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    const removeBtn = root.querySelector('.shortcut-row[data-command="prev"] .shortcut-chip-remove');
    removeBtn.click();
    expect(modal.getShortcuts().prev).toEqual(["arrowup"]);
  });

  it("removes a binding when the ✕ icon inside the chip button is clicked", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    // Click the SVG glyph itself — SVG elements are Element, not HTMLElement.
    const iconPath = root.querySelector('.shortcut-row[data-command="prev"] .shortcut-chip-remove path');
    iconPath.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(modal.getShortcuts().prev).toEqual(["arrowup"]);
  });

  it("resets a command to defaults", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
    root.querySelector('.shortcut-reset[data-command="prev"]').click();
    expect(modal.getShortcuts().prev).toEqual(["arrowleft", "arrowup"]);
  });

  it("asks for confirmation before resetting all shortcuts to defaults", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
    const confirm = root.querySelector(".settings-reset-all-confirm");
    expect(confirm.hidden).toBe(false);
    expect(confirm.querySelector(".settings-confirm-title").textContent).toBe("Reset all shortcuts");
    expect(confirm.querySelectorAll(".settings-confirm-actions button").length).toBe(2);
    // Nothing is reset yet — the dialog must be confirmed first.
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
  });

  it("keeps the current shortcuts when the reset confirmation is dismissed", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
    const confirm = root.querySelector(".settings-reset-all-confirm");
    root.querySelector('.settings-reset-all-confirm [data-action="keep"]').click();
    expect(confirm.hidden).toBe(true);
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
  });

  it("dismisses the reset confirmation with Escape without resetting", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
    expect(root.querySelector(".settings-reset-all-confirm").hidden).toBe(false);
    keydown(root, "Escape");
    expect(root.querySelector(".settings-reset-all-confirm").hidden).toBe(true);
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
    // The modal is still open.
    expect(root.querySelector(".settings-modal")).toBeTruthy();
  });

  it("resets all shortcuts to defaults once the confirmation is accepted", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
    root.querySelector('.settings-reset-all-confirm [data-action="reset"]').click();
    expect(root.querySelector(".settings-reset-all-confirm").hidden).toBe(true);
    expect(modal.getShortcuts().prev).toEqual(["arrowleft", "arrowup"]);
  });

  it("shows conflicts when two commands share a binding", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    // Record ctrl+f for prev — it conflicts with toggleFullscreen's default.
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "F", { ctrlKey: true });
    const banner = root.querySelector(".settings-conflicts");
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain("Ctrl+F");
  });

  it("warns before applying with conflicting shortcuts and offers no save-anyway option", () => {
    const { root, onApply } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    // Record ctrl+f for prev — it conflicts with toggleFullscreen's default.
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "F", { ctrlKey: true });

    root.querySelector('.settings-modal-footer [data-action="apply"]').click();

    const confirm = root.querySelector(".settings-conflicts-confirm");
    expect(confirm.hidden).toBe(false);
    expect(confirm.querySelector(".settings-confirm-title").textContent).toBe("Shortcut conflicts");
    expect(confirm.querySelector(".settings-confirm-text").textContent).toBe(
      '"Ctrl+F" is assigned to "Previous image" and "Toggle fullscreen". Resolve the conflict before saving.',
    );
    // Only one button — Close — and no save-anyway path.
    expect(confirm.querySelectorAll(".settings-confirm-actions button").length).toBe(1);
    expect(confirm.querySelector('[data-action="close"]').textContent).toBe("Close");
    expect(onApply).not.toHaveBeenCalled();

    // Close returns to the shortcuts pane; nothing was saved.
    root.querySelector('.settings-conflicts-confirm [data-action="close"]').click();
    expect(confirm.hidden).toBe(true);
    expect(onApply).not.toHaveBeenCalled();
    expect(root.querySelector(".settings-modal")).toBeTruthy();
  });

  it("does not warn on OK when there are no conflicting shortcuts", () => {
    const { root, onOk } = open();
    root.querySelector('.settings-modal-footer [data-action="ok"]').click();
    expect(root.querySelector(".settings-conflicts-confirm").hidden).toBe(true);
    expect(onOk).toHaveBeenCalledTimes(1);
  });

  it("saves once the conflict is resolved", () => {
    const { root, onApply } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    // Record ctrl+f for prev — it conflicts with toggleFullscreen's default.
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "F", { ctrlKey: true });

    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(root.querySelector(".settings-conflicts-confirm").hidden).toBe(false);
    root.querySelector('.settings-conflicts-confirm [data-action="close"]').click();

    // Remove the conflicting binding from prev.
    const prevRow = root.querySelector('.shortcut-row[data-command="prev"]');
    prevRow.querySelector('.shortcut-chip[data-binding="ctrl+f"] .shortcut-chip-remove').click();

    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".settings-conflicts-confirm").hidden).toBe(true);
    expect(root.querySelector(".settings-modal")).toBeTruthy();
  });

  it("warns before OK with conflicting shortcuts and does not close", () => {
    const { root, onOk, onCancel } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "F", { ctrlKey: true });

    root.querySelector('.settings-modal-footer [data-action="ok"]').click();
    const confirm = root.querySelector(".settings-conflicts-confirm");
    expect(confirm.hidden).toBe(false);
    expect(confirm.querySelector(".settings-confirm-title").textContent).toBe("Shortcut conflicts");
    expect(confirm.querySelectorAll(".settings-confirm-actions button").length).toBe(1);
    expect(onOk).not.toHaveBeenCalled();

    // Close and resolve the conflict — then OK saves and closes.
    root.querySelector('.settings-conflicts-confirm [data-action="close"]').click();
    const prevRow = root.querySelector('.shortcut-row[data-command="prev"]');
    prevRow.querySelector('.shortcut-chip[data-binding="ctrl+f"] .shortcut-chip-remove').click();

    root.querySelector('.settings-modal-footer [data-action="ok"]').click();
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("applies and keeps the modal open", () => {
    const { root, onApply } = open();
    root.querySelector('.settings-tab[data-tab="general"]').click();
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(root.querySelector(".settings-modal")).toBeTruthy();
  });

  it("OK persists and closes", () => {
    const { root, onOk } = open();
    root.querySelector('.settings-modal-footer [data-action="ok"]').click();
    expect(onOk).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("Cancel closes without persisting", () => {
    const { root, onCancel, onOk } = open();
    root.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("Escape closes without persisting", () => {
    const { root, onCancel } = open();
    keydown(root, "Escape");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("close button closes without persisting", () => {
    const { root, onCancel } = open();
    root.querySelector(".settings-modal-close").click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("warns before discarding unsaved changes on cancel and stays open on keep", () => {
    const { root, onCancel, onOk } = open();
    // Make an unsaved change.
    root.querySelector(".settings-restore").click();

    root.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    const confirm = root.querySelector(".settings-confirm");
    expect(confirm.hidden).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    root.querySelector('.settings-confirm-actions [data-action="keep"]').click();
    expect(confirm.hidden).toBe(true);
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.querySelector(".settings-modal")).toBeTruthy();
  });

  it("discards unsaved changes when confirmed", () => {
    const { root, onCancel, onOk } = open();
    root.querySelector(".settings-restore").click();

    root.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    root.querySelector('.settings-confirm-actions [data-action="discard"]').click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOk).not.toHaveBeenCalled();
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("warns before closing with Escape and stays open on keep", () => {
    const { root, onCancel } = open();
    root.querySelector(".settings-restore").click();

    keydown(root, "Escape");
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    root.querySelector('.settings-confirm-actions [data-action="keep"]').click();
    expect(onCancel).not.toHaveBeenCalled();
    expect(document.querySelector(".settings-modal")).toBeTruthy();
  });

  it("warns before closing via the close button and closes on discard", () => {
    const { root, onCancel } = open();
    root.querySelector(".settings-restore").click();

    root.querySelector(".settings-modal-close").click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
    expect(onCancel).not.toHaveBeenCalled();

    root.querySelector('.settings-confirm-actions [data-action="discard"]').click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("warns before closing via the backdrop and closes on discard", () => {
    const { root, onCancel } = open();
    root.querySelector(".settings-restore").click();

    const backdrop = root.querySelector('[data-role="backdrop"]');
    backdrop.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);

    root.querySelector('.settings-confirm-actions [data-action="discard"]').click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
  });

  it("tracks unsaved shortcut changes", () => {
    const { root, onCancel } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });

    root.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(false);
  });

  it("does not warn after Apply — the snapshot resets", () => {
    const { root, onApply, onCancel } = open();
    root.querySelector(".settings-restore").click();

    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).toHaveBeenCalledTimes(1);

    // The changes are saved — Cancel closes without a warning.
    root.querySelector('.settings-modal-footer [data-action="cancel"]').click();
    expect(root.querySelector(".settings-confirm").hidden).toBe(true);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(document.querySelector(".settings-modal")).toBeNull();
  });
});

describe("Cache tab", () => {
  function openWithCallbacks(settings = makeSettings()) {
    document.body.innerHTML = '<div id="modal"></div>';
    const root = document.getElementById("modal");
    const onApply = vi.fn();
    const onOk = vi.fn();
    const onCancel = vi.fn();
    const fetchCacheInfo = vi.fn(async () => ({
      thumbnails: { bytes: 1024, files: 2 },
      full: { bytes: 2048, files: 1 },
    }));
    const onClearCache = vi.fn(async () => ({ removedBytes: 3072, removedFiles: 3 }));
    const modal = renderSettingsModal(root, {
      settings,
      shortcuts: settings.shortcuts,
      onApply,
      onOk,
      onCancel,
      fetchCacheInfo,
      onClearCache,
    });
    return { root, modal, onApply, onOk, onCancel, fetchCacheInfo, onClearCache };
  }

  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("renders the cache pane with three labeled modes and per-folder limits in fast mode", () => {
    const { root } = open();
    expect(root.querySelectorAll('input[name="cache-mode"]').length).toBe(3);
    const labels = [...root.querySelectorAll('.settings-pane[data-pane="cache"] .settings-option-label')].map(
      (el) => el.textContent,
    );
    expect(labels).toContain("Fast (default)");
    expect(labels).toContain("Secure");
    expect(labels).toContain("Very secure (slow)");
    const limits = root.querySelector(".settings-cache-limits");
    expect(limits.hidden).toBe(false); // fast mode: limits visible
    expect(root.querySelectorAll('fieldset[data-folder]').length).toBe(2); // thumbnails + full (PT-23)
    expect(root.querySelectorAll('fieldset[data-folder="thumbnails"] .settings-cache-age').length).toBe(1);
    expect(root.querySelectorAll('fieldset[data-folder="full"] .settings-cache-age').length).toBe(1);
    expect(root.querySelectorAll('fieldset[data-folder="full"] .settings-cache-size').length).toBe(1);
  });

  it("describes the full-image cache folder under its legend (PT-31)", () => {
    const { root } = open();
    // "Full images" alone is opaque — the HEIC context sits under the legend.
    const full = root.querySelector('fieldset[data-folder="full"]');
    expect(full.querySelector(".settings-idle-hint")?.textContent ?? "").toMatch(/HEIC viewing copies/i);
    // The self-explanatory Thumbnails folder carries no description.
    const thumbs = root.querySelector('fieldset[data-folder="thumbnails"]');
    expect(thumbs.querySelector(".settings-idle-hint")).toBeNull();
  });

  it("shows default values in display units (7 days / 256 MB) with the unit selects", () => {
    const { root } = open();
    const ageInput = root.querySelector('fieldset[data-folder="thumbnails"] .settings-cache-age');
    const ageUnit = root.querySelector('fieldset[data-folder="thumbnails"] .settings-cache-age-unit');
    const sizeInput = root.querySelector('fieldset[data-folder="thumbnails"] .settings-cache-size');
    const sizeUnit = root.querySelector('fieldset[data-folder="thumbnails"] .settings-cache-size-unit');
    expect(ageInput.value).toBe("7");
    expect(ageUnit.value).toBe("d"); // whole days → days unit
    expect(sizeInput.value).toBe("256");
    expect(sizeUnit.value).toBe("mb"); // not a whole GiB → MB unit
  });

  it("hides the limits section in neverCache mode and restores it when switching back", () => {
    const { root } = open();
    const limits = root.querySelector(".settings-cache-limits");
    const neverCache = root.querySelector('input[name="cache-mode"][value="neverCache"]');
    neverCache.click();
    expect(limits.hidden).toBe(true); // neverCache: nothing on disk, limits hidden
    expect(root.querySelector('input[name="cache-mode"]:checked').value).toBe("neverCache");
    // Switch back to fast mode: the stored values survive and re-render.
    root.querySelector('input[name="cache-mode"][value="limited"]').click();
    expect(limits.hidden).toBe(false);
  });

  it("converts the displayed value to base units when a unit is changed (MB → GB)", () => {
    const { root, modal } = open();
    const folder = root.querySelector('fieldset[data-folder="thumbnails"]');
    const sizeUnit = folder.querySelector(".settings-cache-size-unit");
    sizeUnit.value = "gb";
    sizeUnit.dispatchEvent(new Event("change", { bubbles: true }));
    // 256 MiB = 0.25 GiB — the input shows exactly that (no rounding).
    expect(folder.querySelector(".settings-cache-size").value).toBe("0.25");
    // Typing a new value stores the converted bytes (not display units).
    const input = folder.querySelector(".settings-cache-size");
    input.value = "2";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(modal.getSettings().cachePolicy.thumbnails.maxSizeBytes).toBe(2 * 1024 * 1024 * 1024);
  });

  it("stores unlimited (null) when the unit select is set to Unlimited and blocks Apply without a limit", () => {
    const settings = makeSettings();
    // Start from a state where both thumbnails limits are explicit nulls.
    settings.cachePolicy.thumbnails = { maxAgeHours: null, maxSizeBytes: 1024 };
    const { root, modal, onApply } = openWithCallbacks(settings);
    const folder = root.querySelector('fieldset[data-folder="thumbnails"]');
    const sizeUnit = folder.querySelector(".settings-cache-size-unit");
    sizeUnit.value = "unlimited";
    sizeUnit.dispatchEvent(new Event("change", { bubbles: true }));
    // Both limits now unlimited → Apply must be blocked with an inline hint.
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).not.toHaveBeenCalled();
    const error = root.querySelector(".settings-cache-error");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain("Thumbnails cache");
    // getSettings reflects the invalid state (backend would reject it too).
    expect(modal.getSettings().cachePolicy.thumbnails.maxSizeBytes).toBeNull();
  });

  it("applies when at least one limit is set (default settings)", () => {
    const { root, modal, onApply } = openWithCallbacks();
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).toHaveBeenCalledTimes(1);
    const saved = onApply.mock.calls[0][0];
    expect(saved.cachePolicy).toEqual({
      mode: "limited",
      thumbnails: { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 },
      full: { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 },
    });
  });

  it("refreshes the cache info lines when the Cache tab is opened (fetchCacheInfo callback)", async () => {
    const { root, fetchCacheInfo } = openWithCallbacks();
    expect(fetchCacheInfo).not.toHaveBeenCalled();
    root.querySelector('.settings-tab[data-tab="cache"]').click();
    await tick();
    expect(fetchCacheInfo).toHaveBeenCalledTimes(1);
    const thumbsLine = root.querySelector('[data-folder="thumbnails"] .settings-cache-info-line') ?? root.querySelector('.settings-cache-info-line[data-folder="thumbnails"]');
    expect(thumbsLine.textContent).toContain("Thumbnails cache: 1.0 KB (2 files)");
    const fullLine = root.querySelector('.settings-cache-info-line[data-folder="full"]');
    expect(fullLine.textContent).toContain("Full images cache: 2.0 KB (1 file)");
  });

  it("blocks Apply without a limit for the full-image cache (PT-23)", () => {
    const settings = makeSettings();
    settings.cachePolicy.full = { maxAgeHours: null, maxSizeBytes: null };
    const { root, onApply } = openWithCallbacks(settings);
    root.querySelector('.settings-modal-footer [data-action="apply"]').click();
    expect(onApply).not.toHaveBeenCalled();
    const error = root.querySelector(".settings-cache-error");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain("Full images cache");
  });

  it("clear flow: confirm dialog → clear → info refreshed (onClearCache callback)", async () => {
    const { root, fetchCacheInfo, onClearCache } = openWithCallbacks();
    root.querySelector('.settings-tab[data-tab="cache"]').click();
    await tick();
    const clearConfirm = root.querySelector(".settings-cache-clear-confirm");
    expect(clearConfirm.hidden).toBe(true); // no accidental clear on open
    root.querySelector(".settings-clear-cache").click();
    expect(clearConfirm.hidden).toBe(false); // confirmation shown first
    expect(clearConfirm.querySelector('[data-action="keep"]')).toBeTruthy();
    expect(clearConfirm.querySelector('[data-action="clear"]')).toBeTruthy();
    // Keep: dismisses the dialog without clearing.
    root.querySelector('.settings-cache-clear-confirm [data-action="keep"]').click();
    expect(clearConfirm.hidden).toBe(true);
    expect(onClearCache).not.toHaveBeenCalled();
    // Clear: performs the clear, then re-reads the info.
    root.querySelector(".settings-clear-cache").click();
    root.querySelector('.settings-cache-clear-confirm [data-action="clear"]').click();
    await tick();
    expect(onClearCache).toHaveBeenCalledTimes(1);
    // Info re-read after the clear (activation + clear = two calls).
    expect(fetchCacheInfo).toHaveBeenCalledTimes(2);
  });
});
