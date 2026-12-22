// PicTrain bootstrap: wires settings/theme, the landing screen, the viewer,
// the hover overlay (activity bar + thumbnail strip), the configurable
// shortcuts engine, wheel-driven zoom/navigation, settings modal and drag
// & drop. The window size/position/fullscreen restore is handled by the
// backend before the window is shown.
//
// Everything DOM/Tauri-touching lives here and in the small modules it uses;
// the pure logic (state, settings, viewer helpers, shortcuts engine,
// thumbnail strip logic, overlay markup, landing markup) lives in dedicated,
// unit-tested modules.

import "./style.css";
import {
  createState,
  setList,
  appendToList,
  currentItem,
  next,
  prev,
  goTo,
  setSlideshow,
} from "./state.js";
import { DEFAULT_SETTINGS, loadSettings, saveSettings, applyTheme, mergeSettings, cycleTheme as nextTheme } from "./settings.js";
import { createUpdateService } from "./updater.js";
import { createViewer, toggleFullscreen } from "./viewer.js";
import { renderLanding } from "./components/landing.js";
import { createTitlebar } from "./components/titlebar.js";
import { createThumbnailStrip } from "./thumbnails.js";
import { createOverlay } from "./components/overlay.js";
import { createSlideshowPill } from "./components/slideshow-pill.js";
import { createSlideshow, intervalSecondsToMs } from "./slideshow.js";
import { renderSettingsModal } from "./components/settings-modal.js";
// PT-40: the OS locale tag for date/time formatting (Updates pane).
import { loadSystemLocale } from "./locale.js";
// PT-38: OS family for modifier-key naming and shortcut defaults.
import { isPlatformTag } from "./platform.js";
import { askExpandFolder, cancelExpandDialog, isExpandDialogOpen } from "./components/expand-dialog.js";
import { findCommand, mergeShortcuts } from "./shortcuts.js";
import { convertFileSrc, invoke as tauriInvoke } from "@tauri-apps/api/core";

const IMAGE_EXTENSIONS = [
  "jpg",
  "jpeg",
  "png",
  "tif",
  "tiff",
  "gif",
  "webp",
  "bmp",
  "ico",
  "heic",
  "heif",
  "hif",
];

// Commands that only make sense with a list of images loaded.
const VIEWER_ONLY_COMMANDS = new Set([
  "prev",
  "next",
  "first",
  "last",
  "zoomIn",
  "zoomOut",
  "zoomFit",
  "zoomOriginal",
  "toggleZoomLevel",
  "panLeft",
  "panRight",
  "panUp",
  "panDown",
  "panLeftLarge",
  "panRightLarge",
  "panUpLarge",
  "panDownLarge",
  "toggleSlideshow",
  "toggleThumbnails",
  "unloadImages",
]);

// Wheel throttle (ms) for the two wheel functions. The next-previous
// function fires one step per wheel event — the throttle only coalesces a
// browser-split notch (a burst of tiny events within one click) into a
// single step; it never collapses a fast flick, so each click lands.
const WHEEL_ZOOM_THROTTLE_MS = 90;
const WHEEL_STEP_THROTTLE_MS = 30;
// A gap larger than this ends the current wheel gesture — a new direction is
// established from the first event of the next burst. The burst window matches
// the step throttle: dense trackpad streams (a few ms between events) hold one
// direction for the whole flick, while deliberate per-click reversals (a gap of
// ~30 ms or more between clicks) re-establish the direction per click.
const WHEEL_GESTURE_GAP_MS = 30;

let state = createState([]);
let settings = mergeSettings(DEFAULT_SETTINGS);
let viewer = null;
// The custom window title bar (created in bootstrap). Persistent chrome that
// lives outside #app, so it survives landing/viewer switches. `titlebarShell`
// tracks the shell element it was created for — tests re-bootstrap with fresh
// markup, and a stale title bar must be discarded first.
let titlebar = null;
let titlebarShell = null;
let strip = null;
let overlay = null;
let landing = null;
let pill = null;
let slideshow = null;
let themeCleanup = null;
let errorTimer = null;
let keydownBound = false;
// PT-26: skip-mode fast-forward indicator — set while a navigation key is
// held (the chrome shows during the hold, hides instantly on release).
let navHoldActive = false;
let contextMenuBound = false;
let dragDropWired = false;
let windowLeaveWired = false;
// OS-delivered open tracking (PT-7): paths opened via CLI/startup args or a
// `file-opened` event (macOS Finder "Open With"). Deduped so the same file
// never opens twice when both delivery paths overlap during boot.
const osOpenedPaths = new Set();
let fileOpenWired = false;
let modal = null;
let modalOpen = false;
// PT-40: OS locale tag for date/time formatting — resolved once per session
// at bootstrap (fire-and-forget), read by the settings modal when rendered.
let systemLocaleTag = null;
// PT-38: OS family ("macos" | "linux" | "windows"), resolved once at
// bootstrap — the non-macOS default stands outside the Tauri webview.
let platform = "linux";
// In-app updates (PT-5): the service instance + its hourly due-check timer.
let updateService = null;
let updateTimer = null;
let wheelZoomLastAt = 0;
let wheelStepLastAt = 0;
// Wheel gesture direction (-1 | +1 while a burst is in progress, 0 between
// bursts) and the timestamp of the last wheel event — see gestureDirection().
let wheelGestureDir = 0;
let wheelGestureLastAt = 0;

const appRoot = () => document.getElementById("app");

async function invoke(name, args) {
  return tauriInvoke(name, args);
}

// PT-38: resolve the OS family once per session (the backend answers from its
// compile-time target). Awaits before the first settings merge — the shortcut
// defaults and modifier naming depend on it. Outside the Tauri webview (dev
// server, unit tests) the invoke fails and the non-macOS default stands —
// identical behavior to before PT-38.
async function resolvePlatform() {
  try {
    const tag = await invoke("get_platform");
    if (isPlatformTag(tag)) platform = tag;
  } catch {
    // Keep the default — non-Tauri contexts behave as before PT-38.
  }
}

function showError(message) {
  const root = appRoot();
  if (!root) return;
  root.querySelector(".app-error")?.remove();
  const banner = document.createElement("div");
  banner.className = "app-error";
  banner.textContent = message;
  root.appendChild(banner);
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => banner.remove(), 6000);
}

async function showViewer() {
  const root = appRoot();
  if (!root) return;
  destroyViewer();

  viewer = createViewer(root, {
    toUrl: resolveFullUrl,
    onPrev: () => navigate(-1),
    onNext: () => navigate(1),
    onError: (name) => showError(`Couldn't load ${name}`),
    onWheel: handleWheel,
    onSettings: () => openSettingsModal(),
    onToggleTheme: () => cycleTheme(),
    onUnload: () => unloadImages(),
    theme: settings.theme,
    platform,
    fullscreen: await currentFullscreen(),
    transition: settings.slideshow.transition,
    zoomAnchor: settings.zoomAnchor,
    transitionDurationMs: Math.round(settings.slideshow.transitionDuration * 1000),
    // PT-26: prefetch paths (wrap-around, like the state module) — the viewer
    // prefetches them after each settled image and promotes one directly when
    // the user navigates to it. Direction-aware: while a direction is being
    // held, look 2 ahead in it so the next target is fully warm (fetched +
    // decode-warmed) before it is needed; otherwise the immediate ±1.
    getNeighborPaths: (item, direction) => {
      const items = state.items;
      if (!item || items.length < 2) return [];
      let i = items.findIndex((it) => it && it.path === item.path);
      if (i < 0) i = state.index;
      const n = items.length;
      const at = (off) => {
        const p = items[(((i + off) % n) + n) % n]?.path;
        return typeof p === "string" ? p : null;
      };
      if (direction === "next") return [at(1), at(2)].filter(Boolean);
      if (direction === "prev") return [at(-1), at(-2)].filter(Boolean);
      return [at(1), at(-1)].filter(Boolean);
    },
  });

  const viewerRoot = viewer.getRoot();
  const slot = viewer.getThumbnailsSlot();
  if (slot) {
    strip = createThumbnailStrip(slot, {
      resolveThumbUrl: resolveThumbUrl,
      onSelect: (i) => goToIndex(i),
    });
    strip.setItems(state.items, state.index);
  }

  if (viewerRoot) {
    overlay = createOverlay(viewerRoot, {
      onPrev: () => navigate(-1),
      onNext: () => navigate(1),
      onTogglePlay: () => toggleSlideshowAction(),
      idleMs: settings.hideOverlayAfterSeconds * 1000,
      holdOnHover: settings.holdOverlayWhileHovered,
    });
    overlay.setSlideshow(state.slideshow);

    pill = createSlideshowPill(viewerRoot, {
      onTogglePlay: () => toggleEnginePlay(),
      onToggleOrder: () => toggleOrder(),
      onToggleRepeat: () => toggleRepeat(),
      onSelectTransition: (value) => selectTransition(value),
      onExit: () => exitSlideshow(),
    });
  }

  renderCurrent();
  applyUpdateBadge();
  await seedCursorHidden();
}

function destroyViewer() {
  if (landing) {
    landing = null;
  }
  if (overlay) {
    overlay.destroy();
    overlay = null;
  }
  if (pill) {
    pill.destroy();
    pill = null;
  }
  if (strip) {
    strip.destroy();
    strip = null;
  }
  if (viewer) {
    viewer.destroy();
    viewer = null;
  }
  // A fresh viewer starts with no in-flight wheel gesture — a stale direction
  // or timestamp from the previous view must never leak into the new one.
  wheelGestureDir = 0;
  wheelGestureLastAt = 0;
  // The engine is tied to the viewer lifecycle: rebuilding the viewer
  // (open / drop / landing) stops the engine, so a stale timer never
  // survives a list change. The sleep inhibition goes with it (PT-33).
  if (slideshow) {
    slideshow.stop();
    slideshow = null;
    setSlideshowInhibit(false);
  }
}

// Unloads all images: stops the slideshow engine (via destroyViewer),
// clears the list and falls back to the landing page. A no-op when there is
// nothing loaded.
async function unloadImages() {
  if (state.items.length === 0) return;
  state = createState([]);
  await showLanding();
}

// Returns the window's current fullscreen state (best effort — false when
// the window API is unavailable).
async function currentFullscreen() {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    return await getCurrentWindow().isFullscreen();
  } catch {
    return false;
  }
}

// --- Custom window title bar -------------------------------------------

async function currentWindowApi() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return getCurrentWindow();
}

async function startWindowDrag() {
  try { await (await currentWindowApi()).startDragging(); } catch {}
}

async function minimizeWindow() {
  try { await (await currentWindowApi()).minimize(); } catch {}
}

async function toggleWindowMaximize() {
  try {
    const win = await currentWindowApi();
    await win.toggleMaximize();
    if (titlebar) titlebar.setMaximized(await win.isMaximized());
  } catch {}
}

async function closeCurrentWindow() {
  try { await (await currentWindowApi()).close(); } catch {}
}

// PT-48: seeds the native window cursor hidden — called when the viewer
// opens, whose chrome is hidden by default and whose cinema-mode CSS hides
// the cursor too (`.viewer:not(.overlay-visible) … { cursor: none }`). The
// webview only pushes a cursor to the OS once it has seen a real mouse
// event (WebKit gates cursor updates on a known mouse position), so a window
// opened under a stationary pointer — double-clicking an image in the file
// browser, for example — shows the default arrow until the first move. The
// seed closes that gap: on Linux the blank cursor reaches the compositor
// (KWin sends a pointer enter when the window maps under the pointer, which
// arms the serial the cursor push needs). After the first pointer move the
// webview's own DOM-based cursor takes over, so the chrome show/hide cycle
// keeps working unchanged — no restore call is needed. Best effort: a
// failure is logged and never blocks the viewer. (Windows/macOS: tao's
// set_cursor_visible is a known no-op there — tauri#10231 — so the seed is
// harmless until upstream fixes it; the CSS path keeps working as before.)
async function seedCursorHidden() {
  try {
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    await getCurrentWindow().setCursorVisible(false);
  } catch (err) {
    console.error("could not seed the hidden cursor:", err);
  }
}

/**
 * Creates and wires the custom title bar (idempotent). Returns the API, or
 * null when the shell markup is missing (e.g. in unit tests) — callers must
 * treat the title bar as optional chrome.
 */
function initTitlebar() {
  const shell = document.getElementById("shell");
  if (!shell) { titlebar = null; titlebarShell = null; return null; }
  if (titlebar && titlebarShell === shell) return titlebar; // already on this shell
  if (titlebar) { try { titlebar.destroy(); } catch {} ; titlebar = null; titlebarShell = null; }
  try {
    titlebarShell = shell;
    titlebar = createTitlebar(shell, {
      platform,
      onDragStart: () => startWindowDrag().catch(() => {}),
      onMinimize: () => minimizeWindow().catch(() => {}),
      onToggleMaximize: () => toggleWindowMaximize().catch(() => {}),
      onClose: () => closeCurrentWindow().catch(() => {}),
    });
  } catch {
    titlebar = null; // no shell in the DOM — nothing to do
    titlebarShell = null;
  }
  return titlebar;
}

/** Reads the live window state and syncs the title bar to it — fullscreen
 * hides the bar (like the native frame it replaces) and drops the rounded
 * corners, maximized state swaps the toggle icon. Called after every window
 * chrome change and at bootstrap, so a restored (maximized/fullscreen) window
 * is handled too. Best effort — failures leave the bar in its current state. */
async function refreshWindowChrome() {
  if (!titlebar) return;
  try { titlebar.setFullscreen(await currentFullscreen()); } catch {}
  try { titlebar.setMaximized(await (await currentWindowApi()).isMaximized()); } catch {}
}

// Toggles fullscreen and reflects the new state on whichever chrome is
// visible (the viewer's footer button or the landing topbar button).
async function toggleFullscreenAction() {
  try {
    if (viewer) await viewer.toggleFullscreen();
    else {
      const next = await toggleFullscreen();
      if (landing) landing.setFullscreen(next);
    }
  } catch {
    // Fullscreen unavailable (e.g. outside the webview).
  } finally {
    // Keep the title bar in sync with the live fullscreen state.
    if (titlebar) await refreshWindowChrome();
  }
}

async function showLanding() {
  const root = appRoot();
  if (!root) return;
  state = setSlideshow(state, false);
  destroyViewer();
  landing = renderLanding(root, {
    onOpen: () => openViaDialog(false),
    onOpenFolder: () => openViaDialog(true),
    onSettings: () => openSettingsModal(),
    onToggleTheme: () => cycleTheme(),
    onToggleFullscreen: () => toggleFullscreenAction(),
    theme: settings.theme,
    platform,
    fullscreen: await currentFullscreen(),
  });
  applyUpdateBadge();
}

function renderCurrent({ direction = null } = {}) {
  if (!viewer) return;
  const item = currentItem(state);
  viewer.setItem(item, { index: state.index, total: state.items.length, direction });
  viewer.setSlideshow(state.slideshow);
  if (overlay) overlay.setSlideshow(state.slideshow);
  const viewerRoot = viewer.getRoot();
  if (viewerRoot) viewerRoot.classList.toggle("slideshow-mode", state.slideshow);
  if (pill) {
    pill.setState({
      playing: slideshow ? slideshow.isPlaying() : false,
      order: settings.slideshow.order,
      repeat: settings.slideshow.repeat,
      transition: settings.slideshow.transition,
    });
  }
  if (strip) strip.setActive(state.index);
}

function navigate(delta) {
  if (state.items.length === 0) return;
  const direction = delta < 0 ? "prev" : "next";
  state = delta < 0 ? prev(state) : next(state);
  renderCurrent({ direction });
}

function goToIndex(index) {
  if (state.items.length === 0) return;
  const direction = index > state.index ? "next" : index < state.index ? "prev" : null;
  state = goTo(state, index);
  renderCurrent({ direction });
}

// The transition duration the engine excludes from the shown interval — the
// simple transition is instant, so nothing is excluded for it.
function transitionExclusionMs() {
  return settings.slideshow.transition === "simple"
    ? 0
    : Math.round(settings.slideshow.transitionDuration * 1000);
}

// PT-33: hold display+system awake while the slideshow plays; released on
// pause/stop/list-change. The backend command is idempotent (a hold that is
// already live stays, a release without a hold is a no-op), so this is safe
// to call at every transition without tracking state. Best effort — a
// failure is logged and never blocks the slideshow.
//
// The calls are chained: rapid transitions (enter → exit within one tick)
// must not reorder the acquire/release on the backend — Tauri does not
// guarantee the completion order of concurrent invokes.
let inhibitChain = Promise.resolve();
function setSlideshowInhibit(active) {
  inhibitChain = inhibitChain
    .then(() => invoke("set_slideshow_inhibit", { active }))
    .catch((e) => {
      console.error("slideshow sleep inhibition failed:", e);
    });
  return inhibitChain;
}

function getSlideshow() {
  if (!slideshow) {
    slideshow = createSlideshow({
      intervalMs: intervalSecondsToMs(settings.slideshow.interval),
      transitionMs: transitionExclusionMs(),
      order: settings.slideshow.order,
      repeat: settings.slideshow.repeat,
      count: state.items.length,
      getCurrentIndex: () => state.index,
      onAdvance: (nextIndex) => {
        state = goTo(state, nextIndex);
        renderCurrent();
      },
      onStop: () => {
        // The engine stopped at the end of the list — leave slideshow mode.
        // PT-33: the slideshow is over, release the sleep inhibition.
        setSlideshowInhibit(false);
        state = setSlideshow(state, false);
        renderCurrent();
      },
    });
  }
  return slideshow;
}

function enterSlideshow() {
  if (state.items.length === 0) return;
  const engine = getSlideshow();
  engine.setSettings({
    intervalMs: intervalSecondsToMs(settings.slideshow.interval),
    transitionMs: transitionExclusionMs(),
    order: settings.slideshow.order,
    repeat: settings.slideshow.repeat,
  });
  engine.setCount(state.items.length);
  engine.play();
  // PT-33: keep the screen/system awake while the slideshow plays.
  setSlideshowInhibit(true);
  state = setSlideshow(state, true);
  renderCurrent();
}

function exitSlideshow() {
  if (slideshow) slideshow.stop();
  // PT-33: release the hold — leaving slideshow mode ends the presentation.
  setSlideshowInhibit(false);
  state = setSlideshow(state, false);
  renderCurrent();
}

function toggleSlideshowAction() {
  if (state.items.length === 0) return;
  if (state.slideshow) exitSlideshow();
  else enterSlideshow();
}

function toggleEnginePlay() {
  if (state.items.length === 0) return;
  const engine = getSlideshow();
  if (engine.isPlaying()) {
    engine.pause();
    // PT-33 (plan D6): pause is a deliberate act — release the hold and let
    // the OS idle normally; resume re-acquires.
    setSlideshowInhibit(false);
  } else {
    engine.play();
    setSlideshowInhibit(true);
  }
  renderCurrent();
}

async function persistSlideshowSetting(key, value) {
  const merged = mergeSettings({
    ...settings,
    slideshow: { ...settings.slideshow, [key]: value },
  }, platform);
  try {
    settings = await saveSettings(merged);
    if (slideshow) {
      slideshow.setSettings({
        order: settings.slideshow.order,
        repeat: settings.slideshow.repeat,
        transitionMs: transitionExclusionMs(),
      });
    }
    if (viewer) {
      viewer.setTransition(settings.slideshow.transition);
      viewer.setTransitionDuration(Math.round(settings.slideshow.transitionDuration * 1000));
    }
    renderCurrent();
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

function toggleOrder() {
  const nextOrder = settings.slideshow.order === "random" ? "sequential" : "random";
  persistSlideshowSetting("order", nextOrder);
}

function toggleRepeat() {
  const nextRepeat = settings.slideshow.repeat === "endless" ? "once" : "endless";
  persistSlideshowSetting("repeat", nextRepeat);
}

function selectTransition(value) {
  if (!value || value === settings.slideshow.transition) return;
  persistSlideshowSetting("transition", value);
}

function toggleThumbnails() {
  if (!overlay) return false;
  return overlay.toggleThumbnails();
}

// HEIC-family extensions (PT-23): no webview renders HEIC on any platform,
// so these are transcoded to JPEG by the backend before display.
const HEIC_FAMILY_EXTENSIONS = ["heic", "heif", "hif"];

function isHeicFamily(path) {
  if (!path || typeof path !== "string") return false;
  const dot = path.lastIndexOf(".");
  if (dot === -1) return false;
  return HEIC_FAMILY_EXTENSIONS.includes(path.slice(dot + 1).toLowerCase());
}

// Resolves the full-size URL for the viewer: non-HEIC files render directly
// through the asset protocol; HEIC-family files get the backend-transcoded
// JPEG viewing copy (ensure_transcoded_image). Returns null on failure — the
// viewer surfaces the existing "Couldn't load ..." error.
async function resolveFullUrl(path) {
  if (!isHeicFamily(path)) return convertFileSrc(path);
  try {
    const result = await invoke("ensure_transcoded_image", { path });
    if (result && typeof result === "object") {
      if (result.dataUri) return result.dataUri;
      if (result.path) return convertFileSrc(result.path);
    }
    return null;
  } catch {
    return null;
  }
}

async function resolveThumbUrl(item, epoch) {
  if (!item || !item.path) return null;
  try {
    const args = { path: item.path };
    // The strip's monotonic epoch travels to the backend, which drops stale jobs
    // for views that are no longer current (a fast fling must not burn the worker).
    if (epoch !== undefined && epoch !== null) args.epoch = epoch;
    const result = await invoke("ensure_thumbnail", args);
    // Disk modes return a cache path (rendered through the asset protocol);
    // memory hits and neverCache mode return an in-memory data URI instead.
    if (result && typeof result === "object") {
      if (result.dataUri) return result.dataUri;
      if (result.path) return convertFileSrc(result.path);
    }
    return null;
  } catch {
    return null;
  }
}

// Applies an opened image list: replaces or appends per the folderHandling
// setting, selects the main image, preserves the slideshow mode and rebuilds
// the viewer. `selectIndex` is the main image's position in `items` (0 = the
// first); in append mode `selectPath` resolves the main image against the
// merged list instead (it may already exist there — duplicates are skipped).
async function applyOpenedImages(items, { append = false, selectIndex = 0, selectPath = null } = {}) {
  const shouldAppend = append && settings.folderHandling.replace === false;
  const wasSlideshow = state.slideshow;
  if (shouldAppend) {
    state = appendToList(state, items);
    if (selectPath) {
      const index = state.items.findIndex((item) => item && item.path === selectPath);
      if (index >= 0) state = goTo(state, index);
    }
  } else {
    state = setList(items, selectIndex);
  }
  // Re-opening images or the list changing pauses the engine (it is stopped
  // in destroyViewer) — but the mode itself is preserved so the user can
  // resume with the play button.
  if (wasSlideshow) state = setSlideshow(state, true);
  await showViewer();
}

// PT-14: applies a backend expand result. Returns false when the result is
// unusable (empty/missing list) so the caller can fall back to the plain
// open; true when the expanded list was loaded.
async function applyExpanded(expanded, { append = false } = {}) {
  if (!expanded || !Array.isArray(expanded.items) || expanded.items.length === 0) return false;
  const index = Number.isInteger(expanded.index) ? expanded.index : 0;
  const selectPath = expanded.items[index]?.path ?? null;
  await applyOpenedImages(expanded.items, { append, selectIndex: index, selectPath });
  return true;
}

// PT-14: expands a single image to its folder per the expandMode setting.
// Returns true when a list was loaded (the caller must not open the plain
// way); false when expansion does not apply or fails — the plain open then
// handles the path and surfaces any errors of its own; "superseded" when a
// newer open cancelled the Ask dialog — the caller must abort without
// opening anything (the newer drop owns the screen now).
async function tryExpandSingleImage(path, { append = false } = {}) {
  const mode = settings.folderHandling.expandMode;
  try {
    if (mode === "always" || mode === "always-recursive") {
      const expanded = await invoke("expand_single_image", {
        path,
        recursive: mode === "always-recursive",
      });
      return await applyExpanded(expanded, { append });
    }
    if (mode === "ask") {
      // Two scans up front (D7): the cheap non-recursive one is the "Yes"
      // list; the recursive one answers whether sub-folders hold more images
      // — which decides both the recursive option and the count the dialog
      // shows. Both results are reused for the answers (no third scan). A
      // failing recursive scan only removes that option — the non-recursive
      // scan still decides whether to ask at all.
      const expanded = await invoke("expand_single_image", { path, recursive: false });
      if (!expanded || !Array.isArray(expanded.items)) return false;
      let recursive = null;
      try {
        recursive = await invoke("expand_single_image", { path, recursive: true });
        if (!recursive || !Array.isArray(recursive.items)) recursive = null;
      } catch {
        recursive = null;
      }
      const sameFolder = expanded.items.length;
      const subfolderCount = recursive ? Math.max(0, recursive.items.length - sameFolder) : 0;
      const folderName = recursive?.folderName ?? expanded.folderName ?? "";

      if (sameFolder <= 1) {
        if (subfolderCount <= 0) return false; // nothing to expand anywhere — plain open
        // D6 variant: only the recursive choice is meaningful.
        const choice = await askExpandFolder({ folderName, count: subfolderCount, subfolderOnly: true });
        if (choice === "superseded") return "superseded";
        if (choice === "no") return false;
        return await applyExpanded(recursive, { append });
      }

      const choice = await askExpandFolder({ folderName, count: sameFolder, subfolderCount });
      if (choice === "superseded") return "superseded";
      if (choice === "no") return false;
      if (choice === "yes-recursive" && recursive) {
        return await applyExpanded(recursive, { append });
      }
      return await applyExpanded(expanded, { append });
    }
    return false; // unknown mode — plain open
  } catch {
    return false; // any failure — the plain open handles it
  }
}

async function openPaths(paths, { append = false } = {}) {
  if (!paths || paths.length === 0) return;
  // A newer open supersedes any Ask dialog still on screen (D8) — its
  // question is moot now. The superseded open aborts cleanly (it sees
  // "superseded" below); this drop then opens plainly or shows its own
  // dialog — never two dialogs at once.
  cancelExpandDialog();
  // Opening content also dismisses an open settings modal (D9) — the viewer
  // render replaces #app's content, which would otherwise strand the modal
  // with its open-state set (dead shortcuts).
  closeSettingsModal();
  // PT-14: a single image may expand to its whole folder, depending on the
  // expandMode setting. Any failure (or a non-image path) falls through to
  // the plain open below, which surfaces its own errors.
  if (paths.length === 1 && settings.folderHandling.expandMode !== "never") {
    const outcome = await tryExpandSingleImage(paths[0], { append });
    if (outcome === "superseded") return;
    if (outcome) return;
  }
  try {
    const items = await invoke("open_images", { paths });
    if (!items || items.length === 0) {
      showError("no supported images found in the selected paths");
      return;
    }
    await applyOpenedImages(items, { append });
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

// PT-7: opens paths delivered by the OS (startup args or a `file-opened`
// event). Deduped — the same file can arrive through both paths while the
// frontend is booting (event + startup merge); opening it twice would run
// the PT-14 expand flow (and its Ask dialog) twice.
async function openOsPaths(paths) {
  const fresh = paths.filter((p) => !osOpenedPaths.has(p));
  if (fresh.length === 0) return;
  for (const p of fresh) osOpenedPaths.add(p);
  await openPaths(fresh);
}

async function openViaDialog(directory) {
  try {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      directory,
      multiple: true,
      title: directory ? "Open folder" : "Open images",
      filters: directory
        ? []
        : [{ name: "Images", extensions: IMAGE_EXTENSIONS }],
    });
    const paths = Array.isArray(selected) ? selected : selected ? [selected] : [];
    if (paths.length > 0) {
      await openPaths(paths, { append: settings.folderHandling.replace === false });
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

// --- Shortcuts ------------------------------------------------------------

function dispatchCommand(commandId) {
  switch (commandId) {
    case "prev": navigate(-1); break;
    case "next": navigate(1); break;
    case "first": goToIndex(0); break;
    case "last": goToIndex(state.items.length - 1); break;
    case "zoomIn": if (viewer) viewer.zoomIn(); break;
    case "zoomOut": if (viewer) viewer.zoomOut(); break;
    case "zoomFit": if (viewer) viewer.zoomFit(); break;
    case "zoomOriginal": if (viewer) viewer.zoomOriginal(); break;
    case "toggleZoomLevel": if (viewer) viewer.toggleZoomLevel(); break;
    // Pan commands move the visible region toward that direction (the image content shifts
    // opposite — like standard scrolling). Small step for Ctrl, large for Shift.
    case "panLeft": if (viewer) viewer.panBy(settings.panStepSmall, 0); break;
    case "panRight": if (viewer) viewer.panBy(-settings.panStepSmall, 0); break;
    case "panUp": if (viewer) viewer.panBy(0, settings.panStepSmall); break;
    case "panDown": if (viewer) viewer.panBy(0, -settings.panStepSmall); break;
    case "panLeftLarge": if (viewer) viewer.panBy(settings.panStepLarge, 0); break;
    case "panRightLarge": if (viewer) viewer.panBy(-settings.panStepLarge, 0); break;
    case "panUpLarge": if (viewer) viewer.panBy(0, settings.panStepLarge); break;
    case "panDownLarge": if (viewer) viewer.panBy(0, -settings.panStepLarge); break;
    case "toggleFullscreen":
      toggleFullscreenAction().catch(() => {
        // Fullscreen unavailable (e.g. outside the webview).
      });
      break;
    case "toggleSlideshow": toggleSlideshowAction(); break;
    case "toggleThumbnails": toggleThumbnails(); break;
    case "openImport": openViaDialog(false); break;
    case "openImportFolder": openViaDialog(true); break;
    case "settings": openSettingsModal(); break;
    case "unloadImages":
      // The home button is hidden in slideshow mode, so the shortcut is inert
      // there too (the browsing chrome is hidden in the slideshow view).
      if (!state.slideshow) {
        unloadImages().catch(() => {
          // Unload is best effort — never throw from a shortcut.
        });
      }
      break;
    case "quit": quitApp(); break;
  }
}

async function quitApp() {
  await closeCurrentWindow(); // not inside the webview — nothing to do
}

function onKeyDown(event) {
  if (event.defaultPrevented) return;
  // The settings modal and the PT-14 Ask dialog handle their own keys.
  if (modalOpen || isExpandDialogOpen()) return;

  // Escape exits slideshow mode (returns to browsing UI).
  if (event.key === "Escape" && state.slideshow) {
    event.preventDefault();
    exitSlideshow();
    return;
  }

  // Let focused buttons handle Space (native button behavior).
  if (event.key === " ") {
    const target = event.target;
    if (target instanceof HTMLElement && target.matches("button, input, textarea, select, a")) {
      return;
    }
  }

  const commandId = findCommand(settings.shortcuts, event, platform);
  if (!commandId) return;
  if (VIEWER_ONLY_COMMANDS.has(commandId) && state.items.length === 0) return;

  event.preventDefault();

  // PT-26: held-key navigation is rate-limited and deferred (see
  // handleHeldNavKey) — a backlog burst collapses to one advance, and a
  // keyup arriving right behind the backlog cancels it (the release wins).
  // Discrete taps are never gated or deferred — every deliberate press is
  // one image, immediately.
  if (event.repeat && (commandId === "prev" || commandId === "next")) {
    handleHeldNavKey(commandId);
    return;
  }

  dispatchCommand(commandId);
}

// Held-key repeat handling (PT-26). A held key repeats at the OS rate (~30/s)
// — far faster than images load — and repeats pile up in the input queue when
// the main thread is busy, processed in a burst that can land after the user
// already released the key (the keyup queues behind them). Two mechanisms
// tame this without ever guessing input timing:
// - a rate window: at most one repeat-driven navigation per
//   REPEAT_MIN_INTERVAL_MS — a backlog burst collapses to a single advance;
// - a short defer: the navigation fires REPEAT_DEFER_MS later, so a keyup
//   arriving right behind the backlog (the release) cancels it — the release
//   wins and nothing advances after it.
// The deferred navigation still respects the holdNavigation mode: "load"
// drops it while a swap is in flight (navigation advances at the load rate —
// every image loads and displays); "skip" navigates regardless and shows the
// chrome during the hold (hidden instantly on release).
// Throttle constants per holdNavigation mode (PT-26). Measured on the real
// webview, the image pipeline is cheap (a 3 MP image: ~1 ms fetch + ~10 ms
// decode, warm) — the throttle was the dominant per-advance cost, so the
// "load" constants are tuned to it:
// - the rate window only paces defers between accepted navigations; the
//   input-queue burst collapse is owned by the one-deferred-repeat guard, so
//   the window can be small (25 ms — far above the few-ms burst span).
// - the defer (30 ms) catches the keyup queued right behind a backlog (typical
//   drain: 10–30 ms); extreme stalls (multi-second) can still leak at most one
//   advance — bounded and rare.
// - "skip": repeats drive the speed directly — the validated 120/70 feel
//   (~8 images/s, instant stop on release).
const REPEAT_THROTTLE = {
  load: { windowMs: 25, deferMs: 30 },
  skip: { windowMs: 120, deferMs: 70 },
};
let lastRepeatNavAt = 0;
let repeatNavTimer = null;

function handleHeldNavKey(commandId) {
  const throttle = settings.holdNavigation === "skip" ? REPEAT_THROTTLE.skip : REPEAT_THROTTLE.load;
  const now = Date.now();
  if (now - lastRepeatNavAt < throttle.windowMs) return; // burst — collapse
  if (repeatNavTimer !== null) return; // one deferred repeat at a time
  repeatNavTimer = setTimeout(() => {
    repeatNavTimer = null;
    // A keyup cancels the timer — reaching here means no release arrived.
    if (modalOpen || isExpandDialogOpen()) return; // the modal owns the keys now
    if (settings.holdNavigation === "skip") {
      lastRepeatNavAt = Date.now();
      if (overlay) overlay.show();
      navHoldActive = true;
      dispatchCommand(commandId);
      return;
    }
    if (viewer?.isBusy()) return; // throttle — wait for the swap to finish
    lastRepeatNavAt = Date.now();
    dispatchCommand(commandId);
  }, throttle.deferMs);
}

// PT-26: skip-mode fast-forward — the chrome shown while a navigation key was
// held hides instantly on release. A keyup for a navigation key also cancels
// any deferred repeat navigation: the release wins, nothing advances after it
// (the deferred navigation only survives while the key is actually held).
// The keyup is matched through the shortcut engine, so remapped navigation
// bindings work too. A lost keyup (focus change mid-hold) is covered by the
// window-blur chrome hide — and any stale deferred repeat fires at most once.
function onKeyUp(event) {
  const commandId = findCommand(settings.shortcuts, event, platform);
  const isNavKey = commandId === "prev" || commandId === "next";
  if (isNavKey && repeatNavTimer !== null) {
    clearTimeout(repeatNavTimer);
    repeatNavTimer = null;
  }
  if (!navHoldActive || !isNavKey) return;
  navHoldActive = false;
  if (overlay) overlay.hide();
}

// --- Wheel ----------------------------------------------------------------

// The opposite of the configured wheel function (zoom ↔ next-previous) — used while
// the configured modifier is held. Unknown modes fall back to zoom's other side.
function oppositeWheelFunction(mode) {
  return mode === "zoom" ? "next-previous" : "zoom";
}

// True while the configured modifier key is held — read directly off the wheel event,
// so there is no state to track (and nothing that can get stuck when keys are released).
function isWheelModifierHeld(event, modifier) {
  if (modifier === "alt") return Boolean(event.altKey);
  if (modifier === "shift") return Boolean(event.shiftKey);
  if (modifier === "meta") return Boolean(event.metaKey);
  // "ctrl" — the literal Ctrl key (PT-38: modifier values are literal keys;
  // the folded primary-modifier behavior is gone — macOS offers Cmd as its
  // own wheel-modifier option).
  return Boolean(event.ctrlKey);
}

// Resolves the direction of a wheel gesture — one image per click, held for
// the whole burst. A real trackpad stream mixes small events of variable
// magnitude, and the opposite sign at deceleration/jitter; reading prev/next
// off each individual event flips the direction mid-burst and makes the images
// flap back and forth. The gesture's direction is established by the first
// event of a burst and held for the rest of it — an opposite-sign event inside
// the same burst is ignored (deceleration/jitter, not a reversal). The
// direction re-establishes after a pause (a new gesture), so deliberate
// per-click reversals — one image per click on a mechanical wheel — still work.
// Returns the established direction (-1 | +1), or 0 when the event is ignored
// as deceleration/jitter inside the burst. Ignored events are still registered
// as gesture activity, so a deceleration tail never ends the burst early.
function gestureDirection(delta, now) {
  if (now - wheelGestureLastAt > WHEEL_GESTURE_GAP_MS) {
    wheelGestureDir = 0; // burst over — a new direction may be established
  }
  wheelGestureLastAt = now; // any event proves the gesture is alive — even a deceleration tail
  const sign = delta < 0 ? -1 : +1;
  if (wheelGestureDir === 0) { // establish the burst's direction from its first event
    wheelGestureDir = sign;
    return sign;
  }
  if (sign !== wheelGestureDir) return 0; // deceleration/jitter inside the burst — ignore
  return wheelGestureDir;
}

function handleWheel(event) {
  if (!viewer) return;
  event.preventDefault();
  const delta = event.deltaY;
  if (!Number.isFinite(delta) || delta === 0) return;

  const now = Date.now();
  const modifierHeld = isWheelModifierHeld(event, settings.mouseWheelModifier);
  // Establish (or hold) the burst's direction — a mixed-sign stream must not
  // flip navigation back and forth. Ignored events neither step nor touch the
  // gesture clocks — a deceleration tail cannot reset the burst.
  const dir = gestureDirection(delta, now);
  if (dir === 0) return;

  // Hold the configured modifier to temporarily switch the wheel function to its opposite.
  const effective = modifierHeld ? oppositeWheelFunction(settings.mouseWheelFunction) : settings.mouseWheelFunction;

  if (effective === "zoom") {
    if (now - wheelZoomLastAt < WHEEL_ZOOM_THROTTLE_MS) return;
    wheelZoomLastAt = now;
    if (dir < 0) viewer.zoomIn();
    else viewer.zoomOut();
    return;
  }

  // next-previous: one image per wheel click — a fast flick of three clicks
  // moves three images (only a burst of browser-split events is coalesced).
  if (now - wheelStepLastAt < WHEEL_STEP_THROTTLE_MS) return;
  wheelStepLastAt = now;
  if (dir < 0) navigate(-1);
  else navigate(1);
}

// --- Theme quick-cycle ---------------------------------------------------------

/**
 * Cycles the theme (system → light → dark → system), persists the choice and
 * applies it immediately. The landing/footer buttons own the click; this
 * function owns the state, persistence and the button reflections. On save
 * failure the theme is left unchanged (the error banner explains why).
 */
async function cycleTheme() {
  const next = nextTheme(settings.theme);
  const merged = mergeSettings({ ...settings, theme: next }, platform);
  try {
    await saveSettings(merged);
    settings = merged;
    if (themeCleanup) themeCleanup();
    themeCleanup = applyTheme(settings);
    if (viewer) viewer.setTheme(next);
    if (landing) landing.setTheme(next);
    return true;
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

// --- In-app updates (PT-5) ---------------------------------------------------

/**
 * Syncs the update-available red dot to the viewer and landing settings
 * buttons. Both are rebuilt on open/unload, so `showViewer` / `showLanding`
 * call this after recreation as well.
 */
function applyUpdateBadge() {
  const hasUpdate =
    updateService !== null &&
    updateService.state.phase === "available" &&
    updateService.state.supportsInPlaceUpdate;
  if (viewer) viewer.setUpdateBadge(hasUpdate);
  if (landing) landing.setUpdateBadge(hasUpdate);
}

/** Pushes update-state changes to the open modal (live banner/pane refresh).
 *  Indicator-only per plan D5 — nothing here ever opens a popup. */
function syncUpdateUi() {
  applyUpdateBadge();
  if (modalOpen && modal) modal.refreshUpdates();
}

/** Persists one update-service setting immediately (macOS ack — an
 *  acceptance action, not a modal-local edit). */
async function persistUpdateSetting(key, value) {
  const merged = mergeSettings({ ...settings, [key]: value }, platform);
  try {
    settings = await saveSettings(merged);
    return true;
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

/** Persists the last successful check timestamp (best effort — the check
 *  itself succeeded; a persist failure only delays the next due check). */
async function persistLastCheck(epochMs) {
  try {
    settings = await saveSettings(mergeSettings({ ...settings, lastUpdateCheckAt: epochMs }, platform));
  } catch (err) {
    console.warn("update: could not persist last-check timestamp:", err instanceof Error ? err.message : String(err));
  }
}

// --- Settings modal ---------------------------------------------------------

async function applyAndPersist(localSettings, localShortcuts) {
  const merged = mergeSettings({ ...localSettings, shortcuts: localShortcuts }, platform);
  try {
    await saveSettings(merged);
    settings = merged;
    // Apply the boundaries right away (best effort — a failure never blocks
    // the save; it is logged and ignored, like any hygiene sweep).
    try {
      await invoke("cleanup_cache", { keepSources: state.items.map((i) => i.path) });
    } catch (err) {
      console.warn("cache cleanup failed:", err instanceof Error ? err.message : String(err));
    }
    if (overlay) {
      overlay.setIdleMs(settings.hideOverlayAfterSeconds * 1000);
      overlay.setHoldOnHover(settings.holdOverlayWhileHovered);
    }
    if (viewer) {
      viewer.setZoomAnchor(settings.zoomAnchor);
      // Propagate the slideshow transition to the live viewer and the running
      // engine — otherwise a change made through the settings modal would only
      // take effect after the viewer is rebuilt (PT-8).
      viewer.setTransition(settings.slideshow.transition);
      viewer.setTransitionDuration(Math.round(settings.slideshow.transitionDuration * 1000));
    }
    if (slideshow) {
      slideshow.setSettings({
        intervalMs: intervalSecondsToMs(settings.slideshow.interval),
        transitionMs: transitionExclusionMs(),
        order: settings.slideshow.order,
        repeat: settings.slideshow.repeat,
      });
      renderCurrent();
    }
    if (themeCleanup) themeCleanup();
    themeCleanup = applyTheme(settings);
    if (viewer) viewer.setTheme(settings.theme);
    if (landing) landing.setTheme(settings.theme);
    return true;
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
    return false;
  }
}

// Closes an open settings modal from the outside (D9): opening content
// replaces #app's markup (the viewer/landing render sets `innerHTML`), which
// would strand an open modal with `modalOpen` still true — every global
// shortcut would then be ignored until restart. Unapplied edits are
// discarded, like Cancel. The modal's keydown listener lives on its (now
// detached) wrapper, so it can never fire again.
function closeSettingsModal() {
  if (!modalOpen) return;
  modalOpen = false;
  if (modal) {
    try {
      modal.destroy();
    } catch {
      // Best effort — the state reset above is what matters.
    }
    modal = null;
  }
}

function openSettingsModal() {
  if (modalOpen) return;
  const root = appRoot();
  if (!root) return;
  modalOpen = true;
  // The modal renders into its own wrapper so destroying it never touches
  // the viewer/landing markup inside #app.
  const modalRoot = document.createElement("div");
  modalRoot.id = "settings-modal";
  root.appendChild(modalRoot);
  modal = renderSettingsModal(modalRoot, {
    settings,
    shortcuts: settings.shortcuts,
    platform,
    onApply: async (localSettings, localShortcuts) => {
      await applyAndPersist(localSettings, localShortcuts);
    },
    onOk: async (localSettings, localShortcuts) => {
      modalOpen = false;
      modal = null;
      await applyAndPersist(localSettings, localShortcuts);
    },
    fetchCacheInfo: async () => {
      try {
        return await invoke("get_cache_info");
      } catch {
        return null; // keep the "—" lines on a transient failure
      }
    },
    onClearCache: async () => {
      // Clear the cache but keep files for images currently on screen.
      try {
        await invoke("clear_cache", { keepSources: state.items.map((i) => i.path) });
      } catch (err) {
        showError(err instanceof Error ? err.message : String(err));
      }
    },
    // About-tab links (PT-22): open in the default browser via the opener
    // plugin. The capability scopes the plugin to the GitHub / Ko-fi hosts.
    onOpenExternal: async (url) => {
      try {
        await invoke("plugin:opener|open_url", { url });
      } catch (err) {
        showError(`Couldn't open the link: ${err instanceof Error ? err.message : String(err)}`);
      }
    },
    // PT-40: date/time formatting follows the OS region format — the tag was
    // resolved at bootstrap; null until then (webview default, as before).
    getSystemLocale: () => systemLocaleTag,
    // Update service (PT-5): the Updates tab + General banner read and act
    // through this bridge. Null outside a running service (unit tests,
    // non-Tauri contexts) — the pane then shows its "unavailable" note.
    updater: updateService
      ? {
          getState: () => updateService.state,
          check: () => updateService.checkNow(),
          install: () => updateService.install(),
          // PT-54 D2: the channel radio re-checks immediately on selection —
          // with the newly selected channel (the settings file is not written
          // until Apply/OK).
          channelChanged: (channel) => updateService.channelChanged(channel),
          acknowledge: (acknowledged) => persistUpdateSetting("macosUpdatesAcknowledged", acknowledged),
        }
      : null,
    onCancel: () => {
      modalOpen = false;
      modal = null;
    },
  });
}

// --- Drag & drop ------------------------------------------------------------

async function wireWindowLeave() {
  if (windowLeaveWired) return;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    // Emitted by the backend (Linux only) via the native GTK signals: the
    // pointer left the window entirely. Hide the chrome instantly and ignore
    // trailing pointermove events — the DOM cannot reliably detect this.
    await listen("pointer-left-window", () => {
      if (overlay) overlay.markLeft();
    });
    // Emitted when the pointer re-enters the window — clears the sticky
    // hide and shows the chrome again.
    await listen("pointer-entered-window", () => {
      if (overlay) overlay.markEntered();
    });
    windowLeaveWired = true;
  } catch {
    // Not inside the Tauri webview — no native pointer-leave signal.
  }
}

async function wireDragDrop() {
  if (dragDropWired) return;
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "drop" && Array.isArray(event.payload.paths)) {
        openPaths(event.payload.paths, { append: settings.folderHandling.replace === false });
      }
    });
    dragDropWired = true;
  } catch {
    // Not inside the Tauri webview — drag & drop is unavailable.
  }
}

async function wireFileOpenListener() {
  if (fileOpenWired) return;
  try {
    const { listen } = await import("@tauri-apps/api/event");
    // macOS: files opened via Finder "Open With" while the app is running
    // arrive as this event (backend `RunEvent::Opened`). Cold opens are
    // covered by the startup merge in `get_startup_paths`.
    await listen("file-opened", (event) => {
      const paths = event.payload;
      if (Array.isArray(paths) && paths.length > 0) {
        openOsPaths(paths).catch((err) => {
          console.error("file-opened handling failed", err);
        });
      }
    });
    fileOpenWired = true;
  } catch {
    // Not inside the Tauri webview — OS file-open events are unavailable.
  }
}

// --- Bootstrap ----------------------------------------------------------------

export async function bootstrap() {
  // PT-40: resolve the OS locale tag for date/time formatting once per
  // session. Fire-and-forget: loadSystemLocale never rejects (it degrades to
  // the webview locale), and the settings modal reads the tag when rendered —
  // long after bootstrap resolves.
  loadSystemLocale().then((tag) => {
    systemLocaleTag = tag;
  });

  // PT-38: resolve the OS family before the first settings merge — the
  // shortcut defaults and modifier-key naming depend on it.
  await resolvePlatform();

  let loaded;
  try {
    loaded = await loadSettings();
  } catch {
    // Not inside the Tauri webview (or settings unavailable) — use defaults.
    loaded = DEFAULT_SETTINGS;
  }
  settings = mergeSettings(loaded, platform);

  if (themeCleanup) themeCleanup();
  themeCleanup = applyTheme(settings);

  // In-app updates (PT-5): start the service — it loads the installation info
  // and runs the first check when due; an hourly timer re-checks whenever the
  // configured interval says so. Indicator-only (D5): badge + in-settings
  // banner, never a popup. Skipped under the Vite dev server; real dev/E2E
  // builds are additionally gated by the backend detection (never check).
  if (!import.meta.env.DEV) {
    if (updateService === null) {
      updateService = createUpdateService({
        getSettings: () => settings,
        onStateChanged: () => syncUpdateUi(),
        onLastCheckPersist: persistLastCheck,
      });
      updateService.start();
    }
    if (updateTimer === null) {
      updateTimer = setInterval(() => updateService?.maybeCheck(), 3600_000);
    }
  }

  // Create the custom window title bar (idempotent — returns null when the
  // shell markup is absent, e.g. in unit tests) and sync it to the live
  // window state, so a restored (maximized / fullscreen) window reflects its
  // true state in the bar immediately.
  initTitlebar();
  if (titlebar) await refreshWindowChrome();

  await wireWindowLeave();
  await wireDragDrop();

  if (!keydownBound) {
    keydownBound = true;
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("keyup", onKeyUp);
  }

  // The webview's default browser-style context menu is never useful in this
  // app — right-clicks are consumed app-wide (landing, viewer, settings).
  if (!contextMenuBound) {
    contextMenuBound = true;
    document.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  // Close the settings modal via the modal's own destroy path; the global
  // keydown handler stays wired but is ignored while the modal is open.
  // Wire the OS file-open listener before reading the startup paths, so an
  // event arriving in between is handled by exactly one of the two paths
  // (dedup in openOsPaths).
  await wireFileOpenListener();

  let startupPaths = [];
  try {
    startupPaths = await invoke("get_startup_paths");
  } catch {
    startupPaths = [];
  }

  if (startupPaths.length > 0) {
    await openOsPaths(startupPaths);
  } else {
    await showLanding();
  }

  // PT-51 single instance: tell the backend this window's frontend is up and
  // its listeners wired. A hand-off window (second launch forwarded to the
  // running instance) receives its `file-opened` event only after this —
  // until then the emit could be missed. Fire-and-forget outside a webview.
  await announceReady();
}

async function announceReady() {
  try {
    const { emit } = await import("@tauri-apps/api/event");
    await emit("window-ready");
  } catch {
    // Not inside a Tauri webview — no backend is waiting for the signal.
  }
}

// Test-only handle for vitest (not used by the app itself).
export function __getViewer() {
  return viewer;
}

// Test-only handle for vitest: resets the OS-open dedupe state so tests are
// isolated from each other (not used by the app itself).
export function __resetOsOpenedPaths() {
  osOpenedPaths.clear();
}

// Test-only handle for vitest: resets the OS file-open listener wiring flag so
// a test observes a cold bootstrap (not used by the app itself).
export function __resetFileOpenWired() {
  fileOpenWired = false;
}

// Test-only handle for vitest: resets the held-key throttle state (rate
// window, deferred repeat, skip-mode hold) so tests are isolated from each
// other (not used by the app itself).
export function __resetNavThrottle() {
  lastRepeatNavAt = 0;
  if (repeatNavTimer !== null) {
    clearTimeout(repeatNavTimer);
    repeatNavTimer = null;
  }
  navHoldActive = false;
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  bootstrap();
}
