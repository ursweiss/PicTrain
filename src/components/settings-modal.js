// Settings modal: a tabbed preferences window (General / Slideshow /
// File & Folder / Shortcuts) with Apply / Cancel / OK footer.
//
// - Light/dark themed (follows the app theme via CSS variables) with the
//   highlight color as accent.
// - Edits are kept in a local copy until Apply / OK persists them.
// - Shortcuts tab: list of commands × current bindings, capture-key UI
//   (press keys → stored), conflict detection and reset-to-defaults.
// - Escape, the backdrop click or the close button cancels (no save).
//
// Pure rendering helpers are exported for tests; all interaction wiring is
// inside `renderSettingsModal`.

import { COMMANDS, normalizeBinding, formatBindingForDisplay, findConflicts, bindingFromEvent } from "../shortcuts.js";
import { icon } from "../icons.js";
import { SLIDESHOW_TRANSITIONS, TRANSITION_DURATION_MIN, TRANSITION_DURATION_MAX } from "../settings.js";

const TABS = [
  { id: "general", label: "General" },
  { id: "slideshow", label: "Slideshow" },
  { id: "files", label: "File & Folder" },
  { id: "shortcuts", label: "Shortcuts" },
];

const TRANSITIONS = SLIDESHOW_TRANSITIONS;

function cloneSettings(settings) {
  return {
    ...settings,
    slideshow: { ...settings.slideshow },
    folderHandling: { ...settings.folderHandling },
    shortcuts: { ...settings.shortcuts },
  };
}

function modalMarkup(state) {
  const s = state.settings;
  const wheel = s.mouseWheelFunction === "zoom" ? "zoom" : "next-previous";
  const replace = s.folderHandling.replace !== false;
  const order = s.slideshow.order === "random" ? "random" : "sequential";
  const repeat = s.slideshow.repeat === "endless" ? "endless" : "once";
  const transition = s.slideshow.transition || "simple";
  const theme = ["light", "dark", "system"].includes(s.theme) ? s.theme : "system";

  return `
  <div class="settings-modal-backdrop" data-role="backdrop">
    <div class="settings-modal" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <header class="settings-modal-header">
        <h2 id="settings-title">Settings</h2>
        <button type="button" class="settings-modal-close" aria-label="Close settings" title="Close">${icon("close")}</button>
      </header>
      <div class="settings-body">
        <nav class="settings-sidebar" role="tablist" aria-label="Settings sections">
          ${TABS.map((t, i) => `<button type="button" role="tab" class="settings-tab${i === 0 ? " active" : ""}" data-tab="${t.id}" aria-selected="${i === 0}">${t.label}</button>`).join("")}
        </nav>
        <div class="settings-content">
        <section class="settings-pane active" data-pane="general" role="tabpanel">
          <fieldset class="settings-field">
            <legend class="settings-label">Theme</legend>
            <label class="settings-radio"><input type="radio" name="theme" value="system" ${theme === "system" ? "checked" : ""} /> System</label>
            <label class="settings-radio"><input type="radio" name="theme" value="light" ${theme === "light" ? "checked" : ""} /> Light</label>
            <label class="settings-radio"><input type="radio" name="theme" value="dark" ${theme === "dark" ? "checked" : ""} /> Dark</label>
          </fieldset>
          <label class="settings-field">
            <span class="settings-label">Highlight color</span>
            <span class="settings-color-row">
              <input type="color" class="settings-color" value="${s.highlightColor}" aria-label="Highlight color picker" />
              <input type="text" class="settings-color-text" value="${s.highlightColor}" maxlength="7" spellcheck="false" aria-label="Highlight color (hex)" />
            </span>
          </label>
          <fieldset class="settings-field">
            <legend class="settings-label">Mouse wheel function</legend>
            <label class="settings-radio"><input type="radio" name="mouseWheelFunction" value="zoom" ${wheel === "zoom" ? "checked" : ""} /> Zoom in / out</label>
            <label class="settings-radio"><input type="radio" name="mouseWheelFunction" value="next-previous" ${wheel === "next-previous" ? "checked" : ""} /> Next / previous image</label>
          </fieldset>
          <label class="settings-checkbox">
            <input type="checkbox" class="settings-restore" ${s.restoreWindowSizePosition ? "checked" : ""} />
            <span>Restore window size and position</span>
          </label>
        </section>
        <section class="settings-pane" data-pane="slideshow" role="tabpanel" hidden>
          <label class="settings-field">
            <span class="settings-label">Slide interval (seconds)</span>
            <span class="settings-stepper">
              <button type="button" class="settings-step settings-step-interval" data-step="-1" aria-label="Decrease interval">${icon("minus")}</button>
              <input type="number" class="settings-interval" min="1" max="3600" step="1" value="${s.slideshow.interval}" aria-label="Slide interval in seconds" />
              <button type="button" class="settings-step settings-step-interval" data-step="1" aria-label="Increase interval">${icon("plus")}</button>
            </span>
          </label>
          <label class="settings-field">
            <span class="settings-label">Transition</span>
            <span class="settings-select-wrap">
              <select class="settings-transition" aria-label="Transition">
                ${TRANSITIONS.map((t) => `<option value="${t.value}" ${transition === t.value ? "selected" : ""}>${t.label}</option>`).join("")}
              </select>
              <span class="settings-select-chevron" aria-hidden="true">${icon("chevron-down")}</span>
            </span>
          </label>
          <label class="settings-field">
            <span class="settings-label">Transition duration (seconds)</span>
            <span class="settings-stepper">
              <button type="button" class="settings-step settings-step-duration" data-step="-0.1" aria-label="Decrease transition duration">${icon("minus")}</button>
              <input type="number" class="settings-transition-duration" min="${TRANSITION_DURATION_MIN}" max="${TRANSITION_DURATION_MAX}" step="0.1" value="${s.slideshow.transitionDuration ?? 0.5}" aria-label="Transition duration in seconds" />
              <button type="button" class="settings-step settings-step-duration" data-step="0.1" aria-label="Increase transition duration">${icon("plus")}</button>
            </span>
          </label>
          <fieldset class="settings-field">
            <legend class="settings-label">Default order</legend>
            <label class="settings-radio"><input type="radio" name="slideshow-order" value="sequential" ${order === "sequential" ? "checked" : ""} /> Sequential</label>
            <label class="settings-radio"><input type="radio" name="slideshow-order" value="random" ${order === "random" ? "checked" : ""} /> Random</label>
          </fieldset>
          <fieldset class="settings-field">
            <legend class="settings-label">Default repeat</legend>
            <label class="settings-radio"><input type="radio" name="slideshow-repeat" value="once" ${repeat === "once" ? "checked" : ""} /> Once</label>
            <label class="settings-radio"><input type="radio" name="slideshow-repeat" value="endless" ${repeat === "endless" ? "checked" : ""} /> Endless</label>
          </fieldset>
        </section>
        <section class="settings-pane" data-pane="files" role="tabpanel" hidden>
          <label class="settings-checkbox">
            <input type="checkbox" class="settings-recursive" ${s.folderHandling.recursive ? "checked" : ""} />
            <span>Include images in subfolders</span>
          </label>
          <fieldset class="settings-field">
            <legend class="settings-label">Drag &amp; drop behavior</legend>
            <label class="settings-radio"><input type="radio" name="folderHandling-replace" value="replace" ${replace ? "checked" : ""} /> Replace the current list</label>
            <label class="settings-radio"><input type="radio" name="folderHandling-replace" value="add" ${!replace ? "checked" : ""} /> Add to the current list</label>
          </fieldset>
        </section>
        <section class="settings-pane" data-pane="shortcuts" role="tabpanel" hidden>
          <div class="shortcuts-list" role="list"></div>
          <div class="settings-conflicts" role="alert" hidden></div>
          <button type="button" class="settings-reset-all">Reset all to defaults</button>
        </section>
        </div>
      </div>
      <footer class="settings-modal-footer">
        <button type="button" class="btn-secondary" data-action="apply">Apply</button>
        <button type="button" class="btn-secondary" data-action="cancel">Cancel</button>
        <button type="button" class="btn-primary" data-action="ok">OK</button>
      </footer>
    </div>
    <div class="settings-confirm" role="alertdialog" aria-modal="true" aria-label="Unsaved changes" hidden>
      <div class="settings-confirm-dialog">
        <p class="settings-confirm-title">Unsaved changes</p>
        <p class="settings-confirm-text">You have unsaved changes. Discard them and close?</p>
        <div class="settings-confirm-actions">
          <button type="button" class="btn-secondary" data-action="keep">Keep editing</button>
          <button type="button" class="btn-danger" data-action="discard">Discard changes</button>
        </div>
      </div>
    </div>
    <div class="settings-confirm settings-conflicts-confirm" role="alertdialog" aria-modal="true" aria-label="Shortcut conflicts" hidden>
      <div class="settings-confirm-dialog">
        <p class="settings-confirm-title">Shortcut conflicts</p>
        <p class="settings-confirm-text"></p>
        <div class="settings-confirm-actions">
          <button type="button" class="btn-secondary" data-action="close">Close</button>
        </div>
      </div>
    </div>
  </div>`;
}

/**
 * Builds the shortcuts pane rows for every command.
 */
function shortcutsMarkup(state) {
  return COMMANDS.map((cmd) => {
    const list = Array.isArray(state.shortcuts[cmd.id]) ? state.shortcuts[cmd.id] : [];
    const chips = list.map((b) => {
      const n = normalizeBinding(b);
      if (!n) return "";
      return `<span class="shortcut-chip" data-binding="${n}"><kbd>${formatBindingForDisplay(n)}</kbd><button type="button" class="shortcut-chip-remove" aria-label="Remove binding ${formatBindingForDisplay(n)}" title="Remove binding">${icon("close")}</button></span>`;
    }).join("");
    return `
      <div class="shortcut-row" data-command="${cmd.id}" role="listitem">
        <span class="shortcut-label">${cmd.label}</span>
        <span class="shortcut-chips">${chips || '<span class="shortcut-empty">Unbound</span>'}</span>
        <span class="shortcut-actions">
          <button type="button" class="shortcut-capture" data-command="${cmd.id}">Record</button>
          <button type="button" class="shortcut-reset" data-command="${cmd.id}" title="Reset to defaults">Reset</button>
        </span>
      </div>`;
  }).join("");
}

/**
 * Renders the settings modal into `root` and wires every control.
 *
 * Options:
 * - `settings`: the current merged settings (deep-cloned internally).
 * - `shortcuts`: the current merged shortcuts map (or a subset — merged with
 *   defaults internally).
 * - `onApply(settings, shortcuts)`: called on Apply (modal stays open).
 * - `onOk(settings, shortcuts)`: called on OK (modal closes).
 * - `onCancel()`: called on Cancel / close / Escape / backdrop (modal closes).
 *
 * Returns `{ destroy(), getSettings(), getShortcuts() }`.
 */
export function renderSettingsModal(root, { settings, shortcuts, onApply, onOk, onCancel } = {}) {
  if (!root) throw new Error("Missing settings modal root element");

  const state = {
    settings: cloneSettings(settings),
    shortcuts: { ...shortcuts },
  };
  // Deep-copy binding arrays so chip removals never mutate the caller's map.
  for (const cmd of COMMANDS) {
    const list = state.shortcuts[cmd.id];
    state.shortcuts[cmd.id] = Array.isArray(list) ? [...list] : [];
  }

  root.innerHTML = modalMarkup(state);

  const backdrop = root.querySelector('[data-role="backdrop"]');
  const dialog = root.querySelector(".settings-modal");
  const closeBtn = root.querySelector(".settings-modal-close");
  const tabs = [...root.querySelectorAll(".settings-tab")];
  const panes = [...root.querySelectorAll(".settings-pane")];
  const conflictsBox = root.querySelector(".settings-conflicts");
  const footer = root.querySelector(".settings-modal-footer");
  const confirmBox = root.querySelector(".settings-confirm:not(.settings-conflicts-confirm)");
  const confirmKeepBtn = confirmBox.querySelector('.settings-confirm-actions [data-action="keep"]');
  const confirmDiscardBtn = confirmBox.querySelector('.settings-confirm-actions [data-action="discard"]');
  const conflictsConfirmBox = root.querySelector(".settings-conflicts-confirm");
  const conflictsConfirmText = conflictsConfirmBox.querySelector(".settings-confirm-text");
  const conflictsConfirmCloseBtn = conflictsConfirmBox.querySelector('.settings-confirm-actions [data-action="close"]');

  let capturing = null; // command id currently capturing keys

  // --- Dirty tracking ----------------------------------------------------------
  // Snapshots of the initial values; compared on close so the user is warned
  // before unsaved changes are discarded. Apply resets the snapshot.
  function normalizeShortcuts(map) {
    const out = {};
    for (const cmd of COMMANDS) {
      const list = Array.isArray(map[cmd.id]) ? map[cmd.id] : [];
      const norm = list.map((b) => normalizeBinding(b)).filter(Boolean);
      out[cmd.id] = [...new Set(norm)];
    }
    return out;
  }

  function snapshotSettings() {
    return {
      theme: state.settings.theme,
      highlightColor: state.settings.highlightColor,
      mouseWheelFunction: state.settings.mouseWheelFunction,
      restoreWindowSizePosition: state.settings.restoreWindowSizePosition,
      slideshow: { ...state.settings.slideshow },
      folderHandling: { ...state.settings.folderHandling },
    };
  }

  let initialSettings = snapshotSettings();
  let initialShortcuts = normalizeShortcuts(state.shortcuts);

  function resetSnapshot() {
    initialSettings = snapshotSettings();
    initialShortcuts = normalizeShortcuts(state.shortcuts);
  }

  function isDirty() {
    const cur = snapshotSettings();
    for (const key of ["theme", "highlightColor", "mouseWheelFunction", "restoreWindowSizePosition"]) {
      if (cur[key] !== initialSettings[key]) return true;
    }
    if (JSON.stringify(cur.slideshow) !== JSON.stringify(initialSettings.slideshow)) return true;
    if (JSON.stringify(cur.folderHandling) !== JSON.stringify(initialSettings.folderHandling)) return true;
    const curShortcuts = normalizeShortcuts(state.shortcuts);
    for (const cmd of COMMANDS) {
      if (JSON.stringify(curShortcuts[cmd.id] ?? []) !== JSON.stringify(initialShortcuts[cmd.id] ?? [])) return true;
    }
    return false;
  }

  // --- Tabs --------------------------------------------------------------
  function setActiveTab(tabId) {
    for (const tab of tabs) {
      const active = tab.dataset.tab === tabId;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
    }
    for (const pane of panes) {
      const active = pane.dataset.pane === tabId;
      pane.classList.toggle("active", active);
      pane.hidden = !active;
    }
    if (tabId === "shortcuts") renderShortcuts();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
  }

  // --- General tab ----------------------------------------------------------
  const colorInput = root.querySelector(".settings-color");
  const colorText = root.querySelector(".settings-color-text");
  const wheelRadios = [...root.querySelectorAll('input[name="mouseWheelFunction"]')];
  const restoreCheckbox = root.querySelector(".settings-restore");
  const themeRadios = [...root.querySelectorAll('input[name="theme"]')];

  colorInput.addEventListener("input", () => {
    state.settings.highlightColor = colorInput.value;
    colorText.value = colorInput.value;
  });
  colorText.addEventListener("input", () => {
    const v = colorText.value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(v)) {
      state.settings.highlightColor = v.toLowerCase();
      colorInput.value = state.settings.highlightColor;
    }
  });
  colorText.addEventListener("blur", () => {
    // Restore a valid value on blur.
    const v = colorText.value.trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(v)) {
      colorText.value = state.settings.highlightColor;
    }
  });
  for (const radio of wheelRadios) {
    radio.addEventListener("change", () => {
      state.settings.mouseWheelFunction = radio.value;
    });
  }
  restoreCheckbox.addEventListener("change", () => {
    state.settings.restoreWindowSizePosition = restoreCheckbox.checked;
  });
  for (const radio of themeRadios) {
    radio.addEventListener("change", () => {
      state.settings.theme = radio.value;
    });
  }

  // --- Slideshow tab --------------------------------------------------------
  const intervalInput = root.querySelector(".settings-interval");
  const transitionSelect = root.querySelector(".settings-transition");
  const durationInput = root.querySelector(".settings-transition-duration");
  const orderRadios = [...root.querySelectorAll('input[name="slideshow-order"]')];
  const repeatRadios = [...root.querySelectorAll('input[name="slideshow-repeat"]')];

  function clampInterval(value) {
    const n = value === undefined ? Number(intervalInput.value) : Number(value);
    if (!Number.isFinite(n)) return 5;
    return Math.min(Math.max(Math.floor(n), 1), 3600);
  }

  function clampDuration(value) {
    const n = value === undefined ? Number(durationInput.value) : Number(value);
    if (!Number.isFinite(n)) return 0.5;
    // Round to 0.1 s so repeated stepper clicks never drift (0.7999999999…).
    return Math.min(Math.max(Math.round(n * 10) / 10, TRANSITION_DURATION_MIN), TRANSITION_DURATION_MAX);
  }

  intervalInput.addEventListener("input", () => {
    state.settings.slideshow.interval = clampInterval();
  });
  intervalInput.addEventListener("change", () => {
    state.settings.slideshow.interval = clampInterval();
    intervalInput.value = String(state.settings.slideshow.interval);
  });
  for (const btn of root.querySelectorAll(".settings-step-interval")) {
    btn.addEventListener("click", () => {
      const delta = Number(btn.dataset.step) || 0;
      intervalInput.value = String(clampInterval(Number(intervalInput.value) + delta));
      state.settings.slideshow.interval = clampInterval();
    });
  }
  durationInput.addEventListener("input", () => {
    state.settings.slideshow.transitionDuration = clampDuration();
  });
  durationInput.addEventListener("change", () => {
    state.settings.slideshow.transitionDuration = clampDuration();
    durationInput.value = String(state.settings.slideshow.transitionDuration);
  });
  for (const btn of root.querySelectorAll(".settings-step-duration")) {
    btn.addEventListener("click", () => {
      const delta = Number(btn.dataset.step) || 0;
      durationInput.value = String(clampDuration(Number(durationInput.value) + delta));
      state.settings.slideshow.transitionDuration = clampDuration();
    });
  }
  transitionSelect.addEventListener("change", () => {
    state.settings.slideshow.transition = transitionSelect.value;
  });
  for (const radio of orderRadios) {
    radio.addEventListener("change", () => {
      state.settings.slideshow.order = radio.value;
    });
  }
  for (const radio of repeatRadios) {
    radio.addEventListener("change", () => {
      state.settings.slideshow.repeat = radio.value;
    });
  }

  // --- File & Folder tab -----------------------------------------------------
  const recursiveCheckbox = root.querySelector(".settings-recursive");
  const replaceRadios = [...root.querySelectorAll('input[name="folderHandling-replace"]')];

  recursiveCheckbox.addEventListener("change", () => {
    state.settings.folderHandling.recursive = recursiveCheckbox.checked;
  });
  for (const radio of replaceRadios) {
    radio.addEventListener("change", () => {
      state.settings.folderHandling.replace = radio.value === "replace";
    });
  }

  // --- Shortcuts tab ---------------------------------------------------------
  const shortcutsList = root.querySelector(".shortcuts-list");
  const resetAllBtn = root.querySelector(".settings-reset-all");

  function renderShortcuts() {
    shortcutsList.innerHTML = shortcutsMarkup(state);
    renderConflicts();
  }

  function renderConflicts() {
    const conflicts = findConflicts(state.shortcuts);
    if (conflicts.length === 0) {
      conflictsBox.hidden = true;
      conflictsBox.innerHTML = "";
      return;
    }
    conflictsBox.hidden = false;
    conflictsBox.innerHTML = conflicts
      .map((c) => {
        const labels = c.commands
          .map((id) => COMMANDS.find((cmd) => cmd.id === id)?.label ?? id)
          .join(", ");
        return `<div class="settings-conflict-line"><strong>${formatBindingForDisplay(c.binding)}</strong> is assigned to ${labels}</div>`;
      })
      .join("");
    // Mark the conflicted bindings.
    for (const conflict of conflicts) {
      for (const chip of shortcutsList.querySelectorAll(`.shortcut-chip[data-binding="${conflict.binding}"]`)) {
        chip.classList.add("conflict");
      }
    }
  }

  shortcutsList.addEventListener("click", (event) => {
    const target = event.target;
    // SVG elements (e.g. the ✕ icon inside the remove button) are Element,
    // not HTMLElement — accept either so clicks on the glyph bubble through.
    if (!(target instanceof Element)) return;

    const removeBtn = target.closest(".shortcut-chip-remove");
    if (removeBtn) {
      const chip = removeBtn.closest(".shortcut-chip");
      const row = chip.closest(".shortcut-row");
      const commandId = row.dataset.command;
      const binding = chip.dataset.binding;
      state.shortcuts[commandId] = (state.shortcuts[commandId] ?? []).filter(
        (b) => normalizeBinding(b) !== binding,
      );
      renderShortcuts();
      return;
    }

    const captureBtn = target.closest(".shortcut-capture");
    if (captureBtn) {
      startCapture(captureBtn.dataset.command);
      return;
    }

    const resetBtn = target.closest(".shortcut-reset");
    if (resetBtn) {
      const cmd = COMMANDS.find((c) => c.id === resetBtn.dataset.command);
      state.shortcuts[resetBtn.dataset.command] = cmd ? [...cmd.defaultBindings] : [];
      renderShortcuts();
      return;
    }
  });

  resetAllBtn.addEventListener("click", () => {
    for (const cmd of COMMANDS) {
      state.shortcuts[cmd.id] = [...cmd.defaultBindings];
    }
    renderShortcuts();
  });

  function startCapture(commandId) {
    capturing = commandId;
    for (const row of shortcutsList.querySelectorAll(".shortcut-row")) {
      const active = row.dataset.command === commandId;
      row.classList.toggle("capturing", active);
      const chips = row.querySelector(".shortcut-chips");
      if (active) {
        chips.innerHTML = `<span class="shortcut-capture-hint">Press keys\u2026 (Esc to cancel)</span>`;
      }
    }
    const captureBtn = shortcutsList.querySelector(`.shortcut-capture[data-command="${commandId}"]`);
    if (captureBtn) captureBtn.textContent = "Cancel";
  }

  function stopCapture(apply, binding) {
    if (!capturing) return;
    const commandId = capturing;
    capturing = null;
    if (apply && binding) {
      const list = state.shortcuts[commandId] ?? [];
      if (!list.includes(binding)) {
        state.shortcuts[commandId] = [...list, binding];
      }
    }
    renderShortcuts();
  }

  // --- Keyboard ---------------------------------------------------------------
  function handleKeydown(event) {
    if (capturing) {
      event.preventDefault();
      event.stopPropagation();
      const key = (event.key || "").trim().toLowerCase();
      if (key === "escape") {
        stopCapture(false);
        return;
      }
      if (["control", "shift", "alt", "meta", "command", "super"].includes(key)) {
        // Waiting for a non-modifier key; keep the hint visible.
        return;
      }
      const binding = bindingFromEvent(event);
      if (!binding) return;
      stopCapture(true, binding);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (!conflictsConfirmBox.hidden) {
        hideConflictsConfirm();
        return;
      }
      if (!confirmBox.hidden) {
        hideConfirm();
        return;
      }
      requestClose();
    }
  }
  root.addEventListener("keydown", handleKeydown);

  // --- Confirm overlays ──────────────────────────────────────────────────────────
  // Two separate overlays with different shapes: the unsaved-changes warning has
  // Keep editing / Discard changes; the shortcut-conflicts warning has a single
  // Close button — a conflict must be resolved before saving, so there is no
  // "save anyway".
  function showConfirm() {
    // Never leave a key capture half-armed behind the overlay.
    if (capturing) stopCapture(false);
    confirmBox.hidden = false;
    if (confirmKeepBtn) confirmKeepBtn.focus();
  }

  function hideConfirm() {
    confirmBox.hidden = true;
    // Return focus to the dialog so keyboard users can keep editing.
    if (closeBtn) closeBtn.focus();
  }

  function conflictText(conflicts) {
    const lines = conflicts.map((c) => {
      const labels = c.commands
        .map((id) => COMMANDS.find((cmd) => cmd.id === id)?.label ?? id)
        .map((label) => `"${label}"`)
        .join(" and ");
      return `"${formatBindingForDisplay(c.binding)}" is assigned to ${labels}.`;
    });
    return lines.join(" ") + " Resolve the conflict before saving.";
  }

  function showConflictsConfirm(conflicts) {
    // Never leave a key capture half-armed behind the overlay.
    if (capturing) stopCapture(false);
    conflictsConfirmText.textContent = conflictText(conflicts);
    conflictsConfirmBox.hidden = false;
    if (conflictsConfirmCloseBtn) conflictsConfirmCloseBtn.focus();
  }

  function hideConflictsConfirm() {
    conflictsConfirmBox.hidden = true;
    // Return focus to the dialog so keyboard users can keep editing.
    if (closeBtn) closeBtn.focus();
  }

  function currentConflicts() {
    return findConflicts(state.shortcuts);
  }

  // Closes without saving — but only when there are no unsaved changes.
  // Otherwise warns the user first (Keep editing / Discard changes).
  function requestClose() {
    if (isDirty()) {
      showConfirm();
      return;
    }
    close(false);
  }

  function close(apply) {
    root.removeEventListener("keydown", handleKeydown);
    if (apply) {
      if (onOk) onOk(getSettings(), getShortcuts());
    } else {
      if (onCancel) onCancel();
    }
    destroy();
  }

  function getSettings() {
    return cloneSettings(state.settings);
  }

  function getShortcuts() {
    const out = {};
    for (const cmd of COMMANDS) {
      const list = state.shortcuts[cmd.id] ?? [];
      out[cmd.id] = list
        .map((b) => normalizeBinding(b))
        .filter(Boolean);
      // De-dupe while keeping order.
      out[cmd.id] = [...new Set(out[cmd.id])];
    }
    return out;
  }

  for (const btn of root.querySelectorAll('.settings-modal-footer [data-action]')) {
    btn.addEventListener("click", async () => {
      const action = btn.dataset.action;
      if (action === "apply") {
        const conflicts = currentConflicts();
        if (conflicts.length > 0) {
          // A conflict must be resolved before saving — only Close is offered.
          showConflictsConfirm(conflicts);
          return;
        }
        // The changes are being saved — the current state is the new baseline.
        resetSnapshot();
        if (onApply) await onApply(getSettings(), getShortcuts());
      } else if (action === "ok") {
        const conflicts = currentConflicts();
        if (conflicts.length > 0) {
          // A conflict must be resolved before saving — only Close is offered.
          showConflictsConfirm(conflicts);
          return;
        }
        close(true);
      } else if (action === "cancel") {
        requestClose();
      }
    });
  }

  // Unsaved-changes dialog: Keep editing keeps the modal open; Discard changes closes.
  if (confirmKeepBtn) {
    confirmKeepBtn.addEventListener("click", () => hideConfirm());
  }
  if (confirmDiscardBtn) {
    confirmDiscardBtn.addEventListener("click", () => {
      hideConfirm();
      close(false);
    });
  }

  // Conflicts dialog: Close returns to the shortcuts pane — the conflict must
  // be resolved before saving.
  if (conflictsConfirmCloseBtn) {
    conflictsConfirmCloseBtn.addEventListener("click", () => hideConflictsConfirm());
  }

  closeBtn.addEventListener("click", () => requestClose());

  backdrop.addEventListener("mousedown", (event) => {
    // Only a press on the backdrop itself (not the dialog) cancels.
    if (event.target === backdrop) requestClose();
  });

  // The backdrop fills the screen; clicking anywhere on it (including the
  // dialog's padding area) should not cancel. Guard the dialog click.
  dialog.addEventListener("mousedown", (event) => event.stopPropagation());

  function destroy() {
    root.remove();
  }

  return {
    destroy,
    getSettings,
    getShortcuts,
    setActiveTab,
  };
}
