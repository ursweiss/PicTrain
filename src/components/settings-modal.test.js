import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderSettingsModal } from "./settings-modal.js";
import { DEFAULT_SETTINGS } from "../settings.js";

function makeSettings(overrides = {}) {
  return {
    ...DEFAULT_SETTINGS,
    ...overrides,
    slideshow: { ...DEFAULT_SETTINGS.slideshow, ...(overrides.slideshow ?? {}) },
    folderHandling: { ...DEFAULT_SETTINGS.folderHandling, ...(overrides.folderHandling ?? {}) },
    shortcuts: { ...DEFAULT_SETTINGS.shortcuts, ...(overrides.shortcuts ?? {}) },
  };
}

function open(settings = makeSettings()) {
  document.body.innerHTML = '<div id="modal"></div>';
  const root = document.getElementById("modal");
  const onApply = vi.fn();
  const onOk = vi.fn();
  const onCancel = vi.fn();
  const modal = renderSettingsModal(root, {
    settings,
    shortcuts: settings.shortcuts,
    onApply,
    onOk,
    onCancel,
  });
  return { root, modal, onApply, onOk, onCancel };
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
    expect(root.querySelectorAll(".settings-tab").length).toBe(4);
    const general = root.querySelector('[data-pane="general"]');
    expect(general.classList.contains("active")).toBe(true);
    expect(general.hidden).toBe(false);
  });

  it("uses a two-column layout — sidebar categories + content column", () => {
    const { root } = open();
    const sidebar = root.querySelector(".settings-sidebar");
    expect(sidebar).toBeTruthy();
    expect(sidebar.querySelectorAll(".settings-tab").length).toBe(4);

    const content = root.querySelector(".settings-content");
    expect(content).toBeTruthy();
    expect(content.querySelectorAll(".settings-pane").length).toBe(4);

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
    expect(modal.getSettings().highlightColor).toBe("#3b82f6");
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
    expect(root.querySelector('.settings-step[data-step="-1"]').innerHTML).toContain('data-icon="minus"');
    expect(root.querySelector('.settings-step[data-step="1"]').innerHTML).toContain('data-icon="plus"');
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

  it("updates the interval with the stepper", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="slideshow"]').click();
    root.querySelector('.settings-step[data-step="1"]').click();
    expect(modal.getSettings().slideshow.interval).toBe(6);
    root.querySelector('.settings-step[data-step="-1"]').click();
    root.querySelector('.settings-step[data-step="-1"]').click();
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
    root.querySelector(".settings-recursive").click();
    const addRadio = root.querySelector('input[name="folderHandling-replace"][value="add"]');
    addRadio.click();
    const s = modal.getSettings();
    expect(s.folderHandling.recursive).toBe(true);
    expect(s.folderHandling.replace).toBe(false);
  });

  it("renders the shortcuts tab with a row per command", () => {
    const { root } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    const rows = root.querySelectorAll(".shortcut-row");
    expect(rows.length).toBe(17);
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

  it("resets all shortcuts to defaults", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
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
