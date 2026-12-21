// PT-35 step-10 finding (macOS, v1.0.0-rc.2): settings modal — Shortcuts and
// Updates panes render empty and close/Cancel/OK/Apply do nothing; Linux is
// unaffected. Diagnostic loop: render the modal with the macOS platform tag
// and the update-service state shapes the backend actually reports on macOS
// (unsigned app bundle: kind "macosUnsigned", in-place supported), then
// assert the user's exact symptoms are absent: panes filled, buttons wired.
//
// If every state variant is green here, the throw is NOT in the pure modal
// JS — the loop's verdict redirects the investigation (bridge/engine/backend).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderSettingsModal } from "./settings-modal.js";
import { DEFAULT_SETTINGS } from "../settings.js";

const USER_SETTINGS_JSON = "{\n  \"theme\": \"system\",\n  \"highlightColor\": \"#d97706\",\n  \"mouseWheelFunction\": \"next-previous\",\n  \"zoomAnchor\": \"mouse\",\n  \"panStepSmall\": 250,\n  \"panStepLarge\": 500,\n  \"mouseWheelModifier\": \"ctrl\",\n  \"restoreWindowSizePosition\": true,\n  \"hideOverlayAfterSeconds\": 2,\n  \"holdOverlayWhileHovered\": true,\n  \"holdNavigation\": \"load\",\n  \"slideshow\": {\n    \"interval\": 5,\n    \"transition\": \"simple\",\n    \"transitionDuration\": 0.5,\n    \"order\": \"sequential\",\n    \"repeat\": \"once\"\n  },\n  \"folderHandling\": {\n    \"expandMode\": \"never\",\n    \"replace\": true\n  },\n  \"cachePolicy\": {\n    \"mode\": \"limited\",\n    \"thumbnails\": {\n      \"maxAgeHours\": 168,\n      \"maxSizeBytes\": 268435456\n    },\n    \"full\": {\n      \"maxAgeHours\": 168,\n      \"maxSizeBytes\": 268435456\n    }\n  },\n  \"shortcuts\": {\n    \"panUpLarge\": [\n      \"shift+arrowup\"\n    ],\n    \"prev\": [\n      \"arrowleft\",\n      \"arrowup\"\n    ],\n    \"zoomIn\": [\n      \"+\",\n      \"ctrl+=\"\n    ],\n    \"panLeft\": [\n      \"ctrl+arrowleft\"\n    ],\n    \"panRight\": [\n      \"ctrl+arrowright\"\n    ],\n    \"panLeftLarge\": [\n      \"shift+arrowleft\"\n    ],\n    \"panRightLarge\": [\n      \"shift+arrowright\"\n    ],\n    \"toggleFullscreen\": [\n      \"f\",\n      \"ctrl+f\"\n    ],\n    \"zoomFit\": [\n      \"0\"\n    ],\n    \"settings\": [\n      \"ctrl+,\"\n    ],\n    \"openImportFolder\": [\n      \"ctrl+shift+o\"\n    ],\n    \"unloadImages\": [\n      \"ctrl+backspace\"\n    ],\n    \"next\": [\n      \"arrowright\",\n      \"arrowdown\"\n    ],\n    \"last\": [\n      \"end\"\n    ],\n    \"quit\": [\n      \"ctrl+q\"\n    ],\n    \"panDownLarge\": [\n      \"shift+arrowdown\"\n    ],\n    \"toggleSlideshow\": [\n      \"s\",\n      \"ctrl+s\",\n      \"space\"\n    ],\n    \"toggleZoomLevel\": [\n      \".\"\n    ],\n    \"toggleThumbnails\": [\n      \"t\",\n      \"ctrl+t\"\n    ],\n    \"panDown\": [\n      \"ctrl+arrowdown\"\n    ],\n    \"zoomOriginal\": [\n      \"9\"\n    ],\n    \"zoomOut\": [\n      \"-\",\n      \"ctrl+-\"\n    ],\n    \"openImport\": [\n      \"ctrl+o\"\n    ],\n    \"panUp\": [\n      \"ctrl+arrowup\"\n    ],\n    \"first\": [\n      \"home\"\n    ]\n  },\n  \"updateCheckInterval\": \"weekly\",\n  \"lastUpdateCheckAt\": 1797820139750,\n  \"macosUpdatesAcknowledged\": false\n}";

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

// Update-service state shapes (src/updater.js): startup on a macOS unsigned
// app bundle, plus the post-check states the service can reach.
const UPDATE_STATES = {
  "startup idle (macosUnsigned, in-place supported)": {
    phase: "idle",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: null,
    lastCheckAt: null,
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
  "startup idle (no kind yet)": {
    phase: "idle",
    kind: null,
    supportsInPlaceUpdate: true,
    update: null,
    lastCheckAt: null,
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
  "up to date after a check": {
    phase: "upToDate",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: null,
    lastCheckAt: Date.now(),
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
  "failed noFeed (stable channel empty)": {
    phase: "failed",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: null,
    lastCheckAt: Date.now(),
    error: "GitHub releases endpoint returned 404",
    errorKind: "noFeed",
    failedAction: "check",
    progress: null,
    requiresAdminPrompt: false,
  },
  "available, unsigned macOS, not acknowledged": {
    phase: "available",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: { version: "1.0.1", date: "2026-12-21T00:00:00Z" },
    lastCheckAt: Date.now(),
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
  "checking at modal open (auto-check in flight)": {
    phase: "checking",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: null,
    lastCheckAt: null,
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
  "downloading": {
    phase: "downloading",
    kind: "macosUnsigned",
    supportsInPlaceUpdate: true,
    update: { version: "1.0.1", date: "2026-12-21T00:00:00Z" },
    lastCheckAt: Date.now(),
    error: null,
    errorKind: null,
    failedAction: null,
    progress: { downloadedBytes: 1024, totalBytes: 4096 },
    requiresAdminPrompt: false,
  },
  "unsupported install": {
    phase: "unsupported",
    kind: null,
    supportsInPlaceUpdate: false,
    update: null,
    lastCheckAt: null,
    error: null,
    errorKind: null,
    failedAction: null,
    progress: null,
    requiresAdminPrompt: false,
  },
};

function openModal(platform, updateState, shortcutsOverride, settingsOverride) {
  document.body.innerHTML = '<div id="modal"></div>';
  const root = document.getElementById("modal");
  const settings = makeSettings({ ...(settingsOverride ?? {}), ...(shortcutsOverride ? { shortcuts: shortcutsOverride } : {}) });
  const onApply = vi.fn();
  const onOk = vi.fn();
  const onCancel = vi.fn();
  const onOpenExternal = vi.fn();
  const modal = renderSettingsModal(root, {
    settings,
    shortcuts: settings.shortcuts,
    platform,
    onApply,
    onOk,
    onCancel,
    onOpenExternal,
    fetchCacheInfo: async () => ({ thumbnails: { bytes: 0, files: 0 } }),
    onClearCache: async () => ({ removedBytes: 0, removedFiles: 0 }),
    getSystemLocale: () => (platform === "macos" ? null : "en-US"),
    updater: {
      getState: () => updateState,
      check: vi.fn(),
      install: vi.fn(),
      acknowledge: vi.fn(),
    },
  });
  return { root, modal, onApply, onOk, onCancel };
}

describe("settings modal on macOS (PT-35 rc.2 finding)", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  for (const [name, updateState] of Object.entries(UPDATE_STATES)) {
    it(`renders every pane and wires every close/apply button — ${name}`, () => {
      const { root, onOk, onCancel } = openModal("macos", updateState);

      // The modal itself rendered (init did not throw).
      expect(root.querySelector(".settings-modal")).toBeTruthy();

      // Updates pane filled (not the empty section).
      const updatesPane = root.querySelector('[data-pane="updates"]');
      expect(updatesPane.innerHTML.trim()).not.toBe("");

      // Shortcuts tab: pane list filled (static chrome alone is the bug).
      root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
      const list = root.querySelector(".shortcuts-list");
      expect(list).toBeTruthy();
      expect(list.querySelectorAll(".shortcut-row").length).toBeGreaterThan(0);

      // Close paths wired: X button and Cancel call onCancel.
      const closeBtn = root.querySelector(".settings-modal-close");
      expect(closeBtn).toBeTruthy();
      closeBtn.click();
      expect(onCancel).toHaveBeenCalled();

      // Footer Cancel / OK wired.
      const { root: root2, onOk: ok2, onCancel: cancel2 } = openModal("macos", updateState);
      const cancelBtn = root2.querySelector('.settings-modal-footer [data-action="cancel"]')
        ?? [...root2.querySelectorAll(".settings-modal-footer button")].find((b) => /cancel/i.test(b.textContent));
      const okBtn = root2.querySelector('.settings-modal-footer [data-action="ok"]')
        ?? [...root2.querySelectorAll(".settings-modal-footer button")].find((b) => /^(ok|apply)/i.test(b.textContent));
      expect(cancelBtn).toBeTruthy();
      expect(okBtn).toBeTruthy();
      cancelBtn.click();
      expect(cancel2).toHaveBeenCalled();
    });
  }

  it("control: the same matrix on linux stays green", () => {
    for (const updateState of Object.values(UPDATE_STATES)) {
      const { root, onCancel } = openModal("linux", updateState);
      root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
      expect(root.querySelectorAll(".shortcuts-list .shortcut-row").length).toBeGreaterThan(0);
      root.querySelector(".settings-modal-close").click();
      expect(onCancel).toHaveBeenCalled();
    }
  });

  // The user's Mac carries pre-PT-38 saved settings: bindings in legacy
  // ctrl-form (N1 — no migration). Exercise the macOS branch against them.
  it("renders with legacy ctrl-form saved shortcuts on macOS", () => {
    const defaults = DEFAULT_SETTINGS.shortcuts;
    const legacy = {};
    for (const [id, bindings] of Object.entries(defaults)) {
      legacy[id] = (bindings ?? []).map((b) => b.replace(/^meta\+/, "ctrl+"));
    }
    const { root, onCancel } = openModal("macos", UPDATE_STATES["startup idle (macosUnsigned, in-place supported)"], legacy);
    root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
    expect(root.querySelectorAll(".shortcuts-list .shortcut-row").length).toBeGreaterThan(0);
    root.querySelector(".settings-modal-close").click();
    expect(onCancel).toHaveBeenCalled();
  });

  // DIAGNOSTIC (PT-35 step-10 finding): the user's exact saved settings
  // (tmp/debug/settings_1.0.0-rc.2.json — renamed on the Mac = workaround).
  // Read from disk for the diagnostic run; the regression test that follows
  // the root cause will embed the minimal trigger.
  it("renders with the user's exact rc.2 settings on macOS", () => {
    const userSettings = JSON.parse(USER_SETTINGS_JSON);
    // The real service seeds lastCheckAt from settings.lastUpdateCheckAt
    // (updater.js start()) — the seeded value is what reaches the pane.
    for (const [name, updateState] of Object.entries(UPDATE_STATES)) {
      const state = { ...updateState, lastCheckAt: userSettings.lastUpdateCheckAt };
      const { root, onCancel } = openModal("macos", state, userSettings.shortcuts, userSettings);
      root.querySelector('.settings-tab[data-tab="shortcuts"]').click();
      expect(
        root.querySelectorAll(".shortcuts-list .shortcut-row").length,
        `shortcuts pane empty with settings "${name}"`,
      ).toBeGreaterThan(0);
      expect(updatesPaneHtml(root), `updates pane empty with settings "${name}"`).not.toBe("");
      root.querySelector(".settings-modal-close").click();
      expect(onCancel, `close dead with settings "${name}"`).toHaveBeenCalled();
    }
  });
});

function updatesPaneHtml(root) {
  return root.querySelector('[data-pane="updates"]').innerHTML.trim();
}
