// PicTrain bootstrap: wires settings/theme, the landing screen, the viewer,
// keyboard controls, drag & drop and CLI arguments.
//
// Everything DOM/Tauri-touching lives here and in the small modules it uses;
// the pure logic (state, settings, viewer helpers, landing markup) lives in
// dedicated, unit-tested modules.

import "./style.css";
import {
  createState,
  setList,
  currentItem,
  next,
  prev,
  toggleSlideshow,
} from "./state.js";
import { DEFAULT_SETTINGS, loadSettings, applyTheme } from "./settings.js";
import { createViewer, toggleFullscreen } from "./viewer.js";
import { renderLanding } from "./components/landing.js";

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
];

let state = createState([]);
let viewer = null;
let themeCleanup = null;
let errorTimer = null;
let keydownBound = false;
let dragDropWired = false;

const appRoot = () => document.getElementById("app");

async function invoke(name, args) {
  const { invoke: tauriInvoke } = await import("@tauri-apps/api/core");
  return tauriInvoke(name, args);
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

function navigate(delta) {
  if (state.items.length === 0) return;
  state = delta < 0 ? prev(state) : next(state);
  renderCurrent();
}

function toggleSlideshowAction() {
  if (state.items.length === 0) return;
  state = toggleSlideshow(state);
  renderCurrent();
}

function renderCurrent() {
  if (!viewer) return;
  const item = currentItem(state);
  viewer.setItem(item, { index: state.index, total: state.items.length });
  viewer.setSlideshow(state.slideshow);
}

function showViewer() {
  const root = appRoot();
  if (!root) return;
  if (viewer) {
    viewer.destroy();
    viewer = null;
  }
  viewer = createViewer(root, {
    onPrev: () => navigate(-1),
    onNext: () => navigate(1),
    onToggleSlideshow: () => toggleSlideshowAction(),
    onError: (name) => showError(`Couldn't load ${name}`),
  });
  renderCurrent();
}

function showLanding() {
  const root = appRoot();
  if (!root) return;
  if (viewer) {
    viewer.destroy();
    viewer = null;
  }
  renderLanding(root, {
    onOpen: () => openViaDialog(false),
    onOpenFolder: () => openViaDialog(true),
  });
}

async function openPaths(paths) {
  if (!paths || paths.length === 0) return;
  try {
    const items = await invoke("open_images", { paths });
    state = setList(items);
    showViewer();
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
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
      await openPaths(paths);
    }
  } catch (err) {
    showError(err instanceof Error ? err.message : String(err));
  }
}

function onKeyDown(event) {
  if (event.defaultPrevented) return;
  const key = event.key;

  // Fullscreen toggle works everywhere (landing or viewer).
  if ((event.ctrlKey || event.metaKey) && event.shiftKey && (key === "F" || key === "f")) {
    event.preventDefault();
    toggleFullscreen().catch(() => {
      // Fullscreen unavailable (e.g. outside the webview).
    });
    return;
  }

  if (key === " ") {
    // Let focused buttons handle Space (native button behavior).
    const target = event.target;
    if (target instanceof HTMLElement && target.matches("button, input, textarea, select, a")) {
      return;
    }
    event.preventDefault();
    toggleSlideshowAction();
    return;
  }

  if (state.items.length === 0) return;

  if (key === "ArrowLeft") {
    event.preventDefault();
    navigate(-1);
    return;
  }
  if (key === "ArrowRight") {
    event.preventDefault();
    navigate(1);
    return;
  }
  if ((event.ctrlKey || event.metaKey) && (key === "=" || key === "+")) {
    event.preventDefault();
    if (viewer) viewer.zoomIn();
    return;
  }
  if ((event.ctrlKey || event.metaKey) && key === "-") {
    event.preventDefault();
    if (viewer) viewer.zoomOut();
    return;
  }
  if (key === "0") {
    event.preventDefault();
    if (viewer) viewer.zoomFit();
  }
}

async function wireDragDrop() {
  if (dragDropWired) return;
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().onDragDropEvent((event) => {
      if (event.payload.type === "drop" && Array.isArray(event.payload.paths)) {
        openPaths(event.payload.paths);
      }
    });
    dragDropWired = true;
  } catch {
    // Not inside the Tauri webview — drag & drop is unavailable.
  }
}

export async function bootstrap() {
  let settings;
  try {
    settings = await loadSettings();
  } catch {
    // Not inside the Tauri webview (or settings unavailable) — use defaults.
    settings = DEFAULT_SETTINGS;
  }
  if (themeCleanup) themeCleanup();
  themeCleanup = applyTheme(settings);

  await wireDragDrop();

  if (!keydownBound) {
    keydownBound = true;
    document.addEventListener("keydown", onKeyDown);
  }

  let startupPaths = [];
  try {
    startupPaths = await invoke("get_startup_paths");
  } catch {
    startupPaths = [];
  }

  if (startupPaths.length > 0) {
    await openPaths(startupPaths);
    return;
  }
  showLanding();
}

if (typeof document !== "undefined" && document.getElementById("app")) {
  bootstrap();
}
