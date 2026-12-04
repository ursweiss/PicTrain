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
    expect(rows.length).toBe(13);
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
    expect(modal.getShortcuts().prev).toEqual(["arrowleft"]);
  });

  it("removes a binding via its chip button", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    const removeBtn = root.querySelector('.shortcut-row[data-command="prev"] .shortcut-chip-remove');
    removeBtn.click();
    expect(modal.getShortcuts().prev).toEqual([]);
  });

  it("resets a command to defaults", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    expect(modal.getShortcuts().prev).toContain("ctrl+arrowright");
    root.querySelector('.shortcut-reset[data-command="prev"]').click();
    expect(modal.getShortcuts().prev).toEqual(["arrowleft"]);
  });

  it("resets all shortcuts to defaults", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "ArrowRight", { ctrlKey: true });
    root.querySelector(".settings-reset-all").click();
    expect(modal.getShortcuts().prev).toEqual(["arrowleft"]);
  });

  it("shows conflicts when two commands share a binding", () => {
    const { root, modal } = open();
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    // Record ctrl+shift+f for prev — it conflicts with toggleFullscreen's default.
    root.querySelector('.shortcut-capture[data-command="prev"]').click();
    keydown(root, "F", { ctrlKey: true, shiftKey: true });
    const banner = root.querySelector(".settings-conflicts");
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain("Ctrl+Shift+F");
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
