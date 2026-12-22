// Settings modal: a tabbed preferences window (General / Viewer / Slideshow /
// File & Folder / Cache / Shortcuts / Updates / About) with Apply / Cancel / OK
// footer.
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

import { COMMANDS, normalizeBinding, formatBindingForDisplay, findConflicts, bindingFromEvent, defaultBindingsFor } from "../shortcuts.js";
import { icon } from "../icons.js";
// PT-38: platform-aware modifier naming — Cmd on macOS, Ctrl elsewhere; the
// wheel-modifier options include Cmd only on macOS.
import { isMacOS, primaryModifierName } from "../platform.js";
import { SLIDESHOW_TRANSITIONS, TRANSITION_DURATION_MIN, TRANSITION_DURATION_MAX, HIDE_OVERLAY_AFTER_SECONDS_MIN, HIDE_OVERLAY_AFTER_SECONDS_MAX, DEFAULT_SETTINGS, ZOOM_ANCHOR_MODES, MOUSE_WHEEL_MODIFIERS, PAN_STEP_MIN, PAN_STEP_MAX, FOLDER_EXPAND_MODES, UPDATE_CHECK_INTERVALS, UPDATE_CHANNELS, ageToDisplay, sizeToDisplay, ageFromDisplay, sizeFromDisplay } from "../settings.js";
// The About tab reuses the landing hero (the app-icon brand art, light + dark
// variants — exactly one shows per theme via CSS, like the landing screen).
import heroLightMarkup from "../assets/icons/landing-hero-light.svg?raw";
import heroDarkMarkup from "../assets/icons/landing-hero-dark.svg?raw";
// The version shown in the About tab. package.json is kept in sync with the
// Tauri build by `npm run check:versions` — no backend round-trip needed.
import pkg from "../../package.json";

const TABS = [
  { id: "general", label: "General" },
  { id: "viewer", label: "Viewer" },
  { id: "slideshow", label: "Slideshow" },
  { id: "files", label: "File & Folder" },
  { id: "cache", label: "Cache" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "updates", label: "Updates" },
  { id: "about", label: "About" },
];

// --- About tab (PT-22) ------------------------------------------------------
// Display-only pane: logo, name + version, project links and the license.
// The links open in the default browser through the opener plugin — the
// webview itself never navigates (see the click wiring in renderSettingsModal).
export const ABOUT_REPO_URL = "https://github.com/ursweiss/PicTrain";
export const ABOUT_LICENSE_URL = `${ABOUT_REPO_URL}/blob/main/LICENSE`;
export const ABOUT_LINKS = Object.freeze([
  Object.freeze({ id: "github", label: "GitHub repository", url: ABOUT_REPO_URL, icon: "github" }),
  Object.freeze({ id: "issues", label: "Support & issues", url: `${ABOUT_REPO_URL}/issues`, icon: "lifebuoy" }),
  Object.freeze({ id: "kofi", label: "Support on Ko-fi", url: "https://ko-fi.com/whity2k", icon: "kofi" }),
]);

/** Markup for the About pane content (pure, testable). */
export function aboutMarkup() {
  return `
    <div class="settings-about-logo" aria-hidden="true">${heroLightMarkup}${heroDarkMarkup}</div>
    <div class="settings-about-name">PicTrain</div>
    <div class="settings-about-version">Version ${pkg.version}</div>
    <nav class="settings-about-links" aria-label="Project links">
      ${ABOUT_LINKS.map((l) => `<a class="settings-about-link" href="${l.url}" data-link="${l.id}" rel="noopener noreferrer">${icon(l.icon)}<span>${l.label}</span></a>`).join("")}
    </nav>
    <a class="settings-about-license" href="${ABOUT_LICENSE_URL}" data-link="license" rel="noopener noreferrer">Licensed under Apache-2.0</a>`;
}

// --- Updates tab (PT-5) ------------------------------------------------------

/** Human-readable installation-type labels for the Updates pane — the backend
 *  detection command's `kind` values (src-tauri/src/update_support.rs). */
export const UPDATE_KIND_LABELS = Object.freeze({
  appimage: "AppImage",
  deb: "Debian package (.deb)",
  rpm: "RPM package (.rpm)",
  windows: "Windows installer",
  macosUnsigned: "macOS app (unsigned build)",
  packageManaged: "Package manager (system install)",
  dev: "Development build",
});

/** The releases page the "release notes" link opens — the updater manifest
 *  carries no notes (tauri-action leaves `notes` empty), so the pane links
 *  the release page instead. GitHub is within the opener capability scope. */
export const UPDATE_RELEASES_URL = `${ABOUT_REPO_URL}/releases`;

/**
 * Whether the Update action is allowed for the current state. macOS installs
 * are gated behind the D2 acknowledgment (the update service enforces it too
 * — this is the UI mirror). Returns `{ canInstall, gated }`; `gated` explains
 * a disabled button.
 */
export function updateActionState(update, settings) {
  if (!update || update.phase !== "available" || !update.supportsInPlaceUpdate) {
    return { canInstall: false, gated: "" };
  }
  if (update.kind === "macosUnsigned" && !settings?.macosUpdatesAcknowledged) {
    return { canInstall: false, gated: "Acknowledge the macOS security warning first" };
  }
  return { canInstall: true, gated: "" };
}

/** Formats the last-check timestamp (epoch ms) for the status line. `locale`
 *  is the OS locale tag (PT-40) so the date follows the system region format;
 *  omitted, it falls back to the webview default as before. */
export function formatLastCheck(epochMs, locale) {
  const n = Number(epochMs);
  if (!Number.isFinite(n) || n <= 0) return "never";
  // null/undefined → the webview default: macOS answers no locale tag on
  // purpose (system_locale.rs — WebKit follows AppleLocale, PT-40), and
  // toLocaleString(null) would throw. A tag the engine rejects degrades to
  // the same default instead of taking the pane down with it.
  const tag = typeof locale === "string" && locale !== "" ? locale : undefined;
  try {
    return new Date(n).toLocaleString(tag);
  } catch {
    return new Date(n).toLocaleString();
  }
}

/**
 * The General-tab update banner (pure, testable): empty string unless an
 * in-place update is available. D5 — indicator only, inside settings;
 * unsupported installs get their note in the Updates pane instead. PT-54 D4:
 * an update offered by the pre-release channel is labelled as such.
 */
export function updateBannerMarkup(update, settings) {
  if (!update || update.phase !== "available" || !update.supportsInPlaceUpdate) return "";
  const action = updateActionState(update, settings);
  const version = update.update?.version ?? "";
  const channelSuffix = update.channel === "preRelease" ? " (pre-release channel)" : "";
  return `
      <div class="settings-update-banner" role="status">
        <span class="settings-update-banner-text">PicTrain ${version} is available${channelSuffix}.</span>
        <button type="button" class="settings-update-btn settings-update-banner-action" ${action.canInstall ? "" : "disabled"} title="${action.gated || "Download and install the update"}">Update</button>
      </div>`;
}

/**
 * The Updates pane markup for a state (pure, testable). `settings` is the
 * modal's local copy (interval radios + the macOS ack mirror), `update` the
 * update-service state (or null when unavailable), `locale` the OS locale tag
 * for date formatting (PT-40; omitted → webview default).
 *
 * Unsupported installations (D4) get a note only — no interval, no check
 * button, no update button. Everything else renders the full pane.
 */
export function updatesPaneMarkup(settings, update, locale) {
  const kindLabel = update?.kind ? (UPDATE_KIND_LABELS[update.kind] ?? update.kind) : "—";
  const installedLine = `<p class="settings-idle-hint">Installed as: ${kindLabel}</p>`;

  // Note-only layouts (D4 + not-loaded-yet) — same standard fieldset box as
  // every other setting, so the pane looks consistent in every state.
  if (!update) {
    return `
      <h3 class="settings-group-title">Update</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Update status</legend>
        <p class="settings-idle-hint">Update information is unavailable.</p>
        ${installedLine}
      </fieldset>`;
  }
  if (update.phase === "unsupported") {
    const note =
      update.kind === "dev"
        ? "Development build — the updater is disabled."
        : "Updates for this installation are managed by your package manager (e.g. your AUR helper).";
    return `
      <h3 class="settings-group-title">Update</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Update status</legend>
        <p class="settings-idle-hint">${note}</p>
        ${installedLine}
      </fieldset>`;
  }
  if (update.phase === "idle" && !update.supportsInPlaceUpdate) {
    return `
      <h3 class="settings-group-title">Update</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Update status</legend>
        <p class="settings-idle-hint">Loading update information…</p>
        ${installedLine}
      </fieldset>`;
  }

  // Full pane — the status block per phase.
  let status = "";
  let actionBlock = "";
  switch (update.phase) {
    case "checking":
      status = `<p class="settings-update-status">Checking for updates…</p>`;
      break;
    case "upToDate":
      status = `<p class="settings-update-status">PicTrain ${pkg.version} is up to date.</p>`;
      break;
    case "available": {
      const version = update.update?.version ?? "";
      const action = updateActionState(update, settings);
      status = `
        <p class="settings-update-status">PicTrain ${version} is available.</p>
        <a href="${UPDATE_RELEASES_URL}" data-link="release-notes" class="settings-update-notes">View release notes</a>`;
      if (update.channel === "preRelease") {
        status += `<p class="settings-idle-hint">Offered by the pre-release channel — release candidates and finals, published for testing.</p>`;
      }
      if (update.requiresAdminPrompt) {
        status += `<p class="settings-idle-hint">Installs with administrator rights — a system password prompt appears.</p>`;
      }
      if (update.kind === "macosUnsigned") {
        const acked = Boolean(settings?.macosUpdatesAcknowledged);
        status += `
        <div class="settings-update-macos-warning" role="alert">
          <p class="settings-update-macos-warning-title">Unsigned macOS build — read before updating</p>
          <p>The updated app may not start automatically: macOS can block it until you approve it once in <strong>System Settings → Privacy &amp; Security → "Open Anyway"</strong>. The update itself is signature-verified and failure-safe — the previous app is restored if anything goes wrong.</p>
          <label class="settings-checkbox"><input type="checkbox" class="settings-update-macos-ack" ${acked ? "checked" : ""} /> <span>I understand — allow macOS updates</span></label>
        </div>`;
      }
      actionBlock = `
        <button type="button" class="settings-update-btn settings-update-install" ${action.canInstall ? "" : "disabled"} title="${action.gated || "Download and install the update"}">Update to ${version}</button>`;
      break;
    }
    case "downloading": {
      const downloaded = Number(update.progress?.downloadedBytes) || 0;
      const total = Number(update.progress?.totalBytes) || 0;
      const pct = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : null;
      status = `
        <p class="settings-update-status">Downloading update…</p>
        <div class="settings-update-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct ?? 0}">
          <div class="settings-update-progress-fill" style="width: ${pct ?? 0}%"></div>
        </div>
        <p class="settings-idle-hint">${pct !== null ? `${pct}% — ` : ""}${formatCacheBytes(downloaded)}${total > 0 ? ` of ${formatCacheBytes(total)}` : ""}</p>`;
      break;
    }
    case "installed":
      status = `<p class="settings-update-status">Update installed — the app will restart.</p>`;
      break;
    case "failed": {
      // Friendly headline + hint per error kind; the raw error always stays
      // one click away in the details toggle (support-ready, and honest
      // about what the plugin actually returned). Red styling only for the
      // genuinely serious cases: install failures and signature rejections.
      const headlines = {
        noFeed: "No update feed published yet.",
        rateLimit: "GitHub's API rate limit is reached — try again later.",
        network: "Network problem — the update server couldn't be reached.",
        signature: "The update was rejected — its signature didn't verify.",
        malformed: "The update server returned an unreadable response.",
        noTarget: "The feed doesn't offer an update for this installation.",
        config: "The updater is misconfigured (no endpoint set).",
      };
      const hints = {
        noFeed: "The update feed appears at the stable release channel once the first update-enabled version ships — until then, update checks cannot succeed. This is expected; your installation is unaffected.",
        rateLimit: "The pre-release channel discovers releases through GitHub's API, which limits unauthenticated requests per network (60/hour). The limit resets within the hour — checks retry on their own.",
        network: "Check your connection or proxy settings and try again — this is usually transient.",
        signature: "The downloaded file was modified or corrupted. Nothing was installed; official releases verify cleanly.",
        malformed: "The response could not be parsed as an update manifest. Try again later.",
        noTarget: "No matching bundle exists in the feed for this platform/installation type.",
        config: "This build has no update endpoint configured.",
      };
      let headline = headlines[update.errorKind];
      const hint = hints[update.errorKind];
      if (!headline) {
        headline = update.failedAction === "install" ? "Update failed." : "Couldn't check for updates.";
      }
      const serious = update.failedAction === "install" || update.errorKind === "signature";
      status = `
        <p class="settings-update-status${serious ? " settings-update-error" : ""}" role="alert">${headline}</p>
        ${hint ? `<p class="settings-idle-hint">${hint}</p>` : ""}
        <details class="settings-update-details">
          <summary>Error details</summary>
          <p class="settings-idle-hint">Action: ${update.failedAction === "install" ? "install" : "check"}</p>
          <div class="settings-update-error-wrap">
            <pre class="settings-update-error-raw">${escapeHtml(update.error ?? "unknown error")}</pre>
            <button type="button" class="settings-update-copy" title="Copy error to clipboard" aria-label="Copy error to clipboard">${icon("copy")}</button>
          </div>
        </details>`;
      break;
    }
    default: // idle (supported) — not checked yet, or the next check is not due
      status = `<p class="settings-update-status">${
        update.lastCheckAt ? `Last check: ${formatLastCheck(update.lastCheckAt, locale)}.` : "No check run yet."
      }</p>`;
      break;
  }

  const interval = UPDATE_CHECK_INTERVALS.some((i) => i.value === settings?.updateCheckInterval)
    ? settings.updateCheckInterval
    : DEFAULT_SETTINGS.updateCheckInterval;
  const channel = UPDATE_CHANNELS.some((c) => c.value === settings?.updateChannel)
    ? settings.updateChannel
    : DEFAULT_SETTINGS.updateChannel;

  return `
      <h3 class="settings-group-title">Update</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Update status</legend>
        ${status}
        ${actionBlock}
        ${installedLine}
      </fieldset>
      <h3 class="settings-group-title">Release channel</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Receive updates from</legend>
        ${UPDATE_CHANNELS.map(
          (c) =>
            `<label class="settings-radio"><input type="radio" name="updateChannel" value="${c.value}" ${channel === c.value ? "checked" : ""} /> ${c.label}</label>`,
        ).join("")}
        <p class="settings-idle-hint">Stable: final releases only. Pre-release: also release candidates (RCs) — for testing before the final ships.</p>
      </fieldset>
      <h3 class="settings-group-title">Automatic checks</h3>
      <fieldset class="settings-field">
        <legend class="settings-label">Check for updates automatically</legend>
        ${UPDATE_CHECK_INTERVALS.map(
          (i) =>
            `<label class="settings-radio"><input type="radio" name="updateCheckInterval" value="${i.value}" ${interval === i.value ? "checked" : ""} /> ${i.label}</label>`,
        ).join("")}
      </fieldset>
      <button type="button" class="settings-update-btn settings-update-check" ${update.phase === "checking" || update.phase === "downloading" ? "disabled" : ""}>Check for updates</button>`;
}

const TRANSITIONS = SLIDESHOW_TRANSITIONS;

// One-line descriptions for the folder-expansion modes (rendered under each
// radio in the File & Folder tab).
const EXPAND_MODE_DESCRIPTIONS = Object.freeze({
  never: "Open only the image or folder you opened.",
  always: "Open all images in the folder of a single image.",
  "always-recursive": "Also include images in sub-folders — folder opens scan sub-folders too.",
  ask: "Ask each time a single image could open its whole folder.",
});

function cloneSettings(settings) {
  const cp = settings.cachePolicy ?? {};
  return {
    ...settings,
    slideshow: { ...settings.slideshow },
    folderHandling: { ...settings.folderHandling },
    cachePolicy: {
      mode: cp.mode ?? "limited",
      thumbnails: { ...(cp.thumbnails ?? {}) },
      full: { ...(cp.full ?? {}) },
    },
    shortcuts: { ...settings.shortcuts },
  };
}

/** Human-readable byte size for the cache info line (B / KB / MB / GB). */
export function formatCacheBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "0 B";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${Math.floor(n)} B`;
}

/** Formats the per-folder info line, e.g. "Thumbnails cache: 256 KB (12 files)". */
export function formatCacheInfoLine(label, info) {
  const bytes = Number(info?.bytes);
  const files = Number(info?.files);
  if (!Number.isFinite(bytes) || !Number.isFinite(files)) return `${label} cache: —`;
  const plural = files === 1 ? "file" : "files";
  return `${label} cache: ${formatCacheBytes(bytes)} (${files} ${plural})`;
}

/** Display labels for the cache-policy folders — markup legends, validation
 *  messages and info lines all derive from this map (PT-23 added `full`). */
const CACHE_FOLDER_LABELS = { thumbnails: "Thumbnails", full: "Full images" };

/** One-line descriptions under the folder legends (PT-31) — the
 *  self-explanatory "Thumbnails" carries none; `full` needs the HEIC context. */
const CACHE_FOLDER_DESCRIPTIONS = { thumbnails: "", full: "Full-resolution HEIC viewing copies." };

/** One folder section of the Cache tab markup (Thumbnails, Full images). */
function cacheFolderMarkup(folderKey, label, folder) {
  const age = (folder?.maxAgeHours ?? null) != null ? ageToDisplay(folder.maxAgeHours) : null;
  const size = (folder?.maxSizeBytes ?? null) != null ? sizeToDisplay(folder.maxSizeBytes) : null;
  const ageValue = age ? String(age.value) : "";
  const sizeValue = size ? String(size.value) : "";
  const ageUnit = age ? age.unit : "unlimited";
  const sizeUnit = size ? size.unit : "unlimited";
  const desc = CACHE_FOLDER_DESCRIPTIONS[folderKey] ?? "";
  return `
    <fieldset class="settings-field settings-cache-folder" data-folder="${folderKey}">
      <legend class="settings-label">${label}</legend>
      ${desc ? `<span class="settings-idle-hint">${desc}</span>` : ""}
      <div class="settings-cache-row">
        <span class="settings-cache-field-label" id="cache-age-${folderKey}-label">Age limit</span>
        <input type="number" class="settings-cache-age" min="1" step="1" value="${ageValue}" ${age ? "" : "disabled"} aria-labelledby="cache-age-${folderKey}-label" />
        <select class="settings-cache-age-unit" aria-label="${label} age limit unit">
          <option value="h" ${ageUnit === "h" ? "selected" : ""}>hours</option>
          <option value="d" ${ageUnit === "d" ? "selected" : ""}>days</option>
          <option value="unlimited" ${ageUnit === "unlimited" ? "selected" : ""}>Unlimited</option>
        </select>
      </div>
      <div class="settings-cache-row">
        <span class="settings-cache-field-label" id="cache-size-${folderKey}-label">Size limit</span>
        <input type="number" class="settings-cache-size" min="1" step="1" value="${sizeValue}" ${size ? "" : "disabled"} aria-labelledby="cache-size-${folderKey}-label" />
        <select class="settings-cache-size-unit" aria-label="${label} size limit unit">
          <option value="mb" ${sizeUnit === "mb" ? "selected" : ""}>MB</option>
          <option value="gb" ${sizeUnit === "gb" ? "selected" : ""}>GB</option>
          <option value="unlimited" ${sizeUnit === "unlimited" ? "selected" : ""}>Unlimited</option>
        </select>
      </div>
    </fieldset>`;
}

/** Whole-pixel pan step, clamped to the supported bounds (invalid → default). */
function clampPanStep(value, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < PAN_STEP_MIN) return fallback;
  return Math.min(Math.floor(n), PAN_STEP_MAX);
}

/** Escapes text for safe HTML interpolation — the raw update error is
 *  uncontrolled content (worst case: a server-controlled string) and must
 *  never become markup. */
function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Copies text to the clipboard — the webview's async Clipboard API when
 *  available, the legacy execCommand path otherwise. Returns whether the
 *  copy succeeded (the UI surfaces a failure; it never stays silent). */
async function copyTextToClipboard(text) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to the legacy path
  }
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "absolute";
    area.style.left = "-9999px";
    document.body.appendChild(area);
    area.select();
    const ok = typeof document.execCommand === "function" ? document.execCommand("copy") : false;
    area.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

/** Steps a pan step by `delta` (whole pixels), clamped to the supported bounds — staying at an edge is valid. */
function stepPanStep(value, delta) {
  const n = Number(value);
  if (!Number.isFinite(n)) return PAN_STEP_MIN;
  return Math.min(Math.max(Math.floor(n + delta), PAN_STEP_MIN), PAN_STEP_MAX);
}

function modalMarkup(state, platform) {
  const s = state.settings;
  const mac = isMacOS(platform);
  const wheel = s.mouseWheelFunction === "zoom" ? "zoom" : "next-previous";
  const wheelModifier = MOUSE_WHEEL_MODIFIERS.includes(s.mouseWheelModifier) ? s.mouseWheelModifier : DEFAULT_SETTINGS.mouseWheelModifier;
  const holdNav = s.holdNavigation === "skip" ? "skip" : "load";
  const zoomAnchor = ZOOM_ANCHOR_MODES.includes(s.zoomAnchor) ? s.zoomAnchor : DEFAULT_SETTINGS.zoomAnchor;
  const panStepSmall = clampPanStep(s.panStepSmall, DEFAULT_SETTINGS.panStepSmall);
  const panStepLarge = clampPanStep(s.panStepLarge, DEFAULT_SETTINGS.panStepLarge);
  const replace = s.folderHandling.replace !== false;
  const expandMode = FOLDER_EXPAND_MODES.some((m) => m.value === s.folderHandling.expandMode)
    ? s.folderHandling.expandMode
    : DEFAULT_SETTINGS.folderHandling.expandMode;
  const order = s.slideshow.order === "random" ? "random" : "sequential";
  const repeat = s.slideshow.repeat === "endless" ? "endless" : "once";
  const transition = s.slideshow.transition || "simple";
  const theme = ["light", "dark", "system"].includes(s.theme) ? s.theme : "system";
  const hideAfter = Number.isFinite(Number(s.hideOverlayAfterSeconds)) ? Math.max(HIDE_OVERLAY_AFTER_SECONDS_MIN, Math.min(Math.floor(Number(s.hideOverlayAfterSeconds)), HIDE_OVERLAY_AFTER_SECONDS_MAX)) : DEFAULT_SETTINGS.hideOverlayAfterSeconds;
  const cacheMode = ["limited", "onExit", "neverCache"].includes(s.cachePolicy?.mode) ? s.cachePolicy.mode : "limited";
  const cacheFolder = (key) => s.cachePolicy?.[key] ?? { maxAgeHours: 168, maxSizeBytes: 256 * 1024 * 1024 };
  // PT-38: the wheel-modifier options — macOS offers Cmd (meta) and Ctrl as
  // distinct keys; elsewhere Ctrl/Shift/Alt as before. Cmd is listed first.
  const wheelModifierRadios = [
    ...(mac ? [{ value: "meta", label: "Cmd" }] : []),
    { value: "ctrl", label: "Ctrl" },
    { value: "shift", label: "Shift" },
    { value: "alt", label: "Alt" },
  ]
    .map(({ value, label }) => `<label class="settings-radio"><input type="radio" name="mouseWheelModifier" value="${value}" ${wheelModifier === value ? "checked" : ""} /> ${label}</label>`)
    .join("\n            ");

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
          <div data-role="update-banner" hidden></div>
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
          <div class="settings-field">
            <label class="settings-checkbox">
              <input type="checkbox" class="settings-restore" ${s.restoreWindowSizePosition ? "checked" : ""} />
              <span>Restore window size and position</span>
            </label>
          </div>
        </section>
        <section class="settings-pane" data-pane="viewer" role="tabpanel" hidden>
          <h3 class="settings-group-title">Mouse</h3>
          <fieldset class="settings-field">
            <legend class="settings-label">Mouse wheel function</legend>
            <label class="settings-radio"><input type="radio" name="mouseWheelFunction" value="zoom" ${wheel === "zoom" ? "checked" : ""} /> Zoom in / out</label>
            <label class="settings-radio"><input type="radio" name="mouseWheelFunction" value="next-previous" ${wheel === "next-previous" ? "checked" : ""} /> Next / previous image</label>
          </fieldset>
          <fieldset class="settings-field">
            <legend class="settings-label">Modifier key (wheel mode switch)</legend>
            ${wheelModifierRadios}
            <span class="settings-idle-hint">Hold the modifier while scrolling to temporarily switch between zoom and next/previous image.</span>
          </fieldset>
          <h3 class="settings-group-title">Zoom &amp; pan</h3>
          <fieldset class="settings-field">
            <legend class="settings-label">Zoom anchor</legend>
            <label class="settings-radio"><input type="radio" name="zoomAnchor" value="mouse" ${zoomAnchor === "mouse" ? "checked" : ""} /> Zoom to mouse pointer</label>
            <label class="settings-radio"><input type="radio" name="zoomAnchor" value="center" ${zoomAnchor === "center" ? "checked" : ""} /> Zoom to window center</label>
            <span class="settings-idle-hint">Pointer outside the window always falls back to the center.</span>
          </fieldset>
          <label class="settings-field">
            <span class="settings-label">Small pan step (${primaryModifierName(platform)}+Arrows)</span>
            <span class="settings-stepper">
              <button type="button" class="settings-step settings-step-pan-small" data-step="-10" aria-label="Decrease small pan step">${icon("minus")}</button>
              <input type="number" class="settings-pan-small" min="${PAN_STEP_MIN}" max="${PAN_STEP_MAX}" step="1" value="${panStepSmall}" aria-label="Small pan step in pixels" />
              <button type="button" class="settings-step settings-step-pan-small" data-step="10" aria-label="Increase small pan step">${icon("plus")}</button>
            </span>
            <span class="settings-idle-hint">Small step must be smaller than the large one.</span>
          </label>
          <label class="settings-field">
            <span class="settings-label">Large pan step (Shift+Arrows)</span>
            <span class="settings-stepper">
              <button type="button" class="settings-step settings-step-pan-large" data-step="-10" aria-label="Decrease large pan step">${icon("minus")}</button>
              <input type="number" class="settings-pan-large" min="${PAN_STEP_MIN}" max="${PAN_STEP_MAX}" step="1" value="${panStepLarge}" aria-label="Large pan step in pixels" />
              <button type="button" class="settings-step settings-step-pan-large" data-step="10" aria-label="Increase large pan step">${icon("plus")}</button>
            </span>
          </label>
          <p class="settings-pan-error" role="alert" hidden></p>
          <h3 class="settings-group-title">Navigation</h3>
          <fieldset class="settings-field">
            <legend class="settings-label">While holding a navigation key</legend>
            <label class="settings-radio"><input type="radio" name="holdNavigation" value="load" ${holdNav === "load" ? "checked" : ""} /> Show every image (default)</label>
            <label class="settings-radio"><input type="radio" name="holdNavigation" value="skip" ${holdNav === "skip" ? "checked" : ""} /> Jump ahead</label>
            <span class="settings-idle-hint">Show every image: one per load, nothing skipped. Jump ahead: advances on every key repeat — images may be skipped.</span>
          </fieldset>
          <h3 class="settings-group-title">Overlay</h3>
          <label class="settings-field">
            <span class="settings-label">Hide overlay after (seconds)</span>
            <span class="settings-stepper">
              <button type="button" class="settings-step settings-step-hide-after" data-step="-1" aria-label="Decrease hide delay">${icon("minus")}</button>
              <input type="number" class="settings-hide-after" min="${HIDE_OVERLAY_AFTER_SECONDS_MIN}" max="${HIDE_OVERLAY_AFTER_SECONDS_MAX}" step="1" value="${hideAfter}" aria-label="Hide overlay after (seconds)" />
              <button type="button" class="settings-step settings-step-hide-after" data-step="1" aria-label="Increase hide delay">${icon("plus")}</button>
            </span>
            <span class="settings-idle-hint">0 = never hide</span>
          </label>
          <div class="settings-field">
            <label class="settings-checkbox">
              <input type="checkbox" class="settings-hold-overlay" ${s.holdOverlayWhileHovered !== false ? "checked" : ""} />
              <span class="settings-checkbox-text">Hold the overlay visible while hovering it</span>
            </label>
            <span class="settings-idle-hint">Slideshow mode always hides the overlay after the set time.</span>
          </div>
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
        </section>
        <section class="settings-pane" data-pane="files" role="tabpanel" hidden>
          <fieldset class="settings-field settings-option-group">
            <legend class="settings-label">Open images in same folder</legend>
            ${FOLDER_EXPAND_MODES.map(
              (m) => `<label class="settings-radio settings-option"><input type="radio" name="folderHandling-expand-mode" value="${m.value}" ${expandMode === m.value ? "checked" : ""} /> <span class="settings-option-text"><span class="settings-option-label">${m.label}${m.value === "never" ? " (default)" : ""}</span> <span class="settings-option-desc">${EXPAND_MODE_DESCRIPTIONS[m.value]}</span></span></label>`,
            ).join("")}
          </fieldset>
          <fieldset class="settings-field">
            <legend class="settings-label">Drag &amp; drop behavior</legend>
            <label class="settings-radio"><input type="radio" name="folderHandling-replace" value="replace" ${replace ? "checked" : ""} /> Replace the current list</label>
            <label class="settings-radio"><input type="radio" name="folderHandling-replace" value="add" ${!replace ? "checked" : ""} /> Add to the current list</label>
          </fieldset>
        </section>
        <section class="settings-pane" data-pane="cache" role="tabpanel" hidden>
          <fieldset class="settings-field settings-option-group">
            <legend class="settings-label">Cache behavior</legend>
            <label class="settings-radio settings-option"><input type="radio" name="cache-mode" value="limited" ${cacheMode === "limited" ? "checked" : ""} /> <span class="settings-option-text"><span class="settings-option-label">Fast (default)</span> <span class="settings-option-desc">Bounded on-disk cache — thumbnails load instantly from disk.</span></span></label>
            <label class="settings-radio settings-option"><input type="radio" name="cache-mode" value="onExit" ${cacheMode === "onExit" ? "checked" : ""} /> <span class="settings-option-text"><span class="settings-option-label">Secure</span> <span class="settings-option-desc">Bounded on-disk cache, wiped when the app closes — nothing survives a session.</span></span></label>
            <label class="settings-radio settings-option"><input type="radio" name="cache-mode" value="neverCache" ${cacheMode === "neverCache" ? "checked" : ""} /> <span class="settings-option-text"><span class="settings-option-label">Very secure (slow)</span> <span class="settings-option-desc">Nothing on disk — thumbnails are generated in memory.</span></span></label>
          </fieldset>
          <div class="settings-cache-limits" ${cacheMode === "neverCache" ? 'hidden' : ''}>
            ${cacheFolderMarkup("thumbnails", CACHE_FOLDER_LABELS.thumbnails, cacheFolder("thumbnails"))}
            ${cacheFolderMarkup("full", CACHE_FOLDER_LABELS.full, cacheFolder("full"))}
          </div>
          <div class="settings-cache-info" aria-live="polite">
            <div class="settings-cache-info-line" data-folder="thumbnails">Thumbnails cache: —</div>
            <div class="settings-cache-info-line" data-folder="full">Full images cache: —</div>
          </div>
          <button type="button" class="settings-clear-cache">Clear cache</button>
          <p class="settings-cache-error" role="alert" hidden></p>
        </section>
        <section class="settings-pane" data-pane="shortcuts" role="tabpanel" hidden>
          <div class="shortcuts-list" role="list"></div>
          <div class="settings-conflicts" role="alert" hidden></div>
          <button type="button" class="settings-reset-all">Reset all to defaults</button>
        </section>
        <section class="settings-pane" data-pane="updates" role="tabpanel" hidden>
          <!-- Rendered by renderUpdatesPane from the live update-service
               state (PT-5) — see the pure updatesPaneMarkup helper. -->
        </section>
        <section class="settings-pane settings-about" data-pane="about" role="tabpanel" hidden>
          ${aboutMarkup()}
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
    <div class="settings-confirm settings-cache-clear-confirm" role="alertdialog" aria-modal="true" aria-label="Clear cache" hidden>
      <div class="settings-confirm-dialog">
        <p class="settings-confirm-title">Clear cache</p>
        <p class="settings-confirm-text">Delete all cached thumbnails and full-image copies? Images currently on screen are kept; they will be regenerated when needed.</p>
        <div class="settings-confirm-actions">
          <button type="button" class="btn-secondary" data-action="keep">Keep cache</button>
          <button type="button" class="btn-danger" data-action="clear">Clear cache</button>
        </div>
      </div>
    </div>
    <div class="settings-confirm settings-reset-all-confirm" role="alertdialog" aria-modal="true" aria-label="Reset all shortcuts" hidden>
      <div class="settings-confirm-dialog">
        <p class="settings-confirm-title">Reset all shortcuts</p>
        <p class="settings-confirm-text">Reset all shortcuts to their defaults? Your current bindings will be replaced.</p>
        <div class="settings-confirm-actions">
          <button type="button" class="btn-secondary" data-action="keep">Keep editing</button>
          <button type="button" class="btn-danger" data-action="reset">Reset all to defaults</button>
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
 * Builds the shortcuts pane rows for every command. `platform` (PT-38) names
 * the modifiers in the chips — Cmd on macOS, Ctrl/Super elsewhere.
 */
function shortcutsMarkup(state, platform) {
  return COMMANDS.map((cmd) => {
    const list = Array.isArray(state.shortcuts[cmd.id]) ? state.shortcuts[cmd.id] : [];
    const chips = list.map((b) => {
      const n = normalizeBinding(b);
      if (!n) return "";
      return `<span class="shortcut-chip" data-binding="${n}"><kbd>${formatBindingForDisplay(n, platform)}</kbd><button type="button" class="shortcut-chip-remove" aria-label="Remove binding ${formatBindingForDisplay(n, platform)}" title="Remove binding">${icon("close")}</button></span>`;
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
 * - `onOpenExternal(url)`: called when an About-tab link is clicked — the
 *   host opens it in the default browser (opener plugin); the webview never
 *   navigates.
 * - `platform`: the OS family ("macos" | "linux" | "windows", PT-38) — the
 *   modifier naming in the Viewer/Shortcuts panes, the wheel-modifier options
 *   (Cmd offered on macOS only) and the shortcut recording follow it. Omit
 *   for the non-macOS behavior.
 *
 * Returns `{ destroy(), getSettings(), getShortcuts() }`.
 */
export function renderSettingsModal(root, { settings, shortcuts, onApply, onOk, onCancel, fetchCacheInfo, onClearCache, onOpenExternal, getSystemLocale, updater, platform } = {}) {
  if (!root) throw new Error("Missing settings modal root element");
  const options = { fetchCacheInfo, onClearCache, onOpenExternal, getSystemLocale };
  // Update-service bridge (PT-5): { getState, check, install, acknowledge }.
  // Null in unit-test / non-Tauri contexts — the pane then shows its
  // "unavailable" note and the banner stays hidden.
  const getUpdateState =
    updater && typeof updater.getState === "function" ? () => updater.getState() : () => null;

  const state = {
    settings: cloneSettings(settings),
    shortcuts: { ...shortcuts },
  };
  // Deep-copy binding arrays so chip removals never mutate the caller's map.
  for (const cmd of COMMANDS) {
    const list = state.shortcuts[cmd.id];
    state.shortcuts[cmd.id] = Array.isArray(list) ? [...list] : [];
  }

  root.innerHTML = modalMarkup(state, platform);

  const backdrop = root.querySelector('[data-role="backdrop"]');
  const dialog = root.querySelector(".settings-modal");
  const closeBtn = root.querySelector(".settings-modal-close");
  const tabs = [...root.querySelectorAll(".settings-tab")];
  const panes = [...root.querySelectorAll(".settings-pane")];
  const conflictsBox = root.querySelector(".settings-conflicts");
  const footer = root.querySelector(".settings-modal-footer");
  const confirmBox = root.querySelector('.settings-confirm:not(.settings-conflicts-confirm):not(.settings-reset-all-confirm)');
  const confirmKeepBtn = confirmBox.querySelector('.settings-confirm-actions [data-action="keep"]');
  const confirmDiscardBtn = confirmBox.querySelector('.settings-confirm-actions [data-action="discard"]');
  const conflictsConfirmBox = root.querySelector(".settings-conflicts-confirm");
  const conflictsConfirmText = conflictsConfirmBox.querySelector(".settings-confirm-text");
  const conflictsConfirmCloseBtn = conflictsConfirmBox.querySelector('.settings-confirm-actions [data-action="close"]');

  let capturing = null; // command id currently capturing keys

  // --- Dirty tracking ----------------------------------------------------------
  // Snapshots of the initial values; compared on close so the user is warned
  // before unsaved changes are discarded. Apply resets the snapshot.
  function cloneCachePolicy(cp) {
    return {
      mode: cp?.mode ?? "limited",
      thumbnails: { ...(cp?.thumbnails ?? {}) },
      full: { ...(cp?.full ?? {}) },
    };
  }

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
      mouseWheelModifier: state.settings.mouseWheelModifier,
      zoomAnchor: state.settings.zoomAnchor,
      panStepSmall: state.settings.panStepSmall,
      panStepLarge: state.settings.panStepLarge,
      restoreWindowSizePosition: state.settings.restoreWindowSizePosition,
      hideOverlayAfterSeconds: state.settings.hideOverlayAfterSeconds,
      holdOverlayWhileHovered: state.settings.holdOverlayWhileHovered,
      updateCheckInterval: state.settings.updateCheckInterval,
      updateChannel: state.settings.updateChannel,
      slideshow: { ...state.settings.slideshow },
      folderHandling: { ...state.settings.folderHandling },
      cachePolicy: cloneCachePolicy(state.settings.cachePolicy),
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
    for (const key of ["theme", "highlightColor", "mouseWheelFunction", "mouseWheelModifier", "zoomAnchor", "panStepSmall", "panStepLarge", "restoreWindowSizePosition", "hideOverlayAfterSeconds", "holdOverlayWhileHovered", "updateCheckInterval", "updateChannel"]) {
      if (cur[key] !== initialSettings[key]) return true;
    }
    if (JSON.stringify(cur.slideshow) !== JSON.stringify(initialSettings.slideshow)) return true;
    if (JSON.stringify(cur.folderHandling) !== JSON.stringify(initialSettings.folderHandling)) return true;
    if (JSON.stringify(cur.cachePolicy) !== JSON.stringify(initialSettings.cachePolicy)) return true;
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
    if (tabId === "cache") refreshCacheInfo();
  }

  for (const tab of tabs) {
    tab.addEventListener("click", () => setActiveTab(tab.dataset.tab));
  }

  // --- Update service (PT-5) -------------------------------------------------
  // The General banner + Updates pane render from the live update-service
  // state; `refreshUpdates()` re-renders both when the state changes (main.js
  // calls it while the modal is open). The interval radio is a modal-local
  // edit (Apply/OK persists it); check / install / acknowledge act
  // immediately through the bridge — the macOS ack is persisted at once, so
  // Cancel must never undo it (and it stays out of the dirty tracking).
  const bannerSlot = root.querySelector('[data-role="update-banner"]');
  const updatesPane = root.querySelector('[data-pane="updates"]');

  function renderUpdateBanner() {
    if (!bannerSlot) return;
    const html = updateBannerMarkup(getUpdateState(), state.settings);
    bannerSlot.innerHTML = html;
    bannerSlot.hidden = !html;
    const btn = bannerSlot.querySelector(".settings-update-banner-action");
    if (btn) btn.addEventListener("click", () => updater?.install?.());
  }

  function renderUpdatesPane() {
    if (!updatesPane) return;
    // PT-40: the last-check line renders in the OS locale (null → webview
    // default), so the date follows the system region format.
    updatesPane.innerHTML = updatesPaneMarkup(state.settings, getUpdateState(), options.getSystemLocale?.());
    for (const radio of updatesPane.querySelectorAll('input[name="updateCheckInterval"]')) {
      radio.addEventListener("change", () => {
        state.settings.updateCheckInterval = radio.value;
      });
    }
    // PT-54: the channel is a modal-local edit — Apply/OK persists it like
    // any other setting — but the re-check (D2) fires immediately on the
    // selection, without waiting for the save. The channel is passed
    // explicitly: the settings the service reads are not updated until
    // Apply/OK.
    for (const radio of updatesPane.querySelectorAll('input[name="updateChannel"]')) {
      radio.addEventListener("change", () => {
        state.settings.updateChannel = radio.value;
        updater?.channelChanged?.(radio.value);
      });
    }
    const checkBtn = updatesPane.querySelector(".settings-update-check");
    if (checkBtn) checkBtn.addEventListener("click", () => updater?.check?.());
    const installBtn = updatesPane.querySelector(".settings-update-install");
    if (installBtn) installBtn.addEventListener("click", () => updater?.install?.());
    const ackBox = updatesPane.querySelector(".settings-update-macos-ack");
    if (ackBox) {
      ackBox.addEventListener("change", () => {
        state.settings.macosUpdatesAcknowledged = ackBox.checked;
        updater?.acknowledge?.(ackBox.checked);
        // Re-render both: the pane's Update button unlocks (or re-locks) with
        // the acknowledgment, and the banner's gating stays in sync.
        renderUpdatesPane();
        renderUpdateBanner();
      });
    }
    const notesLink = updatesPane.querySelector('[data-link="release-notes"]');
    if (notesLink) {
      notesLink.addEventListener("click", (event) => {
        event.preventDefault();
        if (options.onOpenExternal) options.onOpenExternal(notesLink.href);
      });
    }
    // Copy button in the expanded details — the raw error one click away
    // from the clipboard (support-friendly). Micro-feedback swaps the glyph
    // briefly; a failure is surfaced the same way (no silent failures).
    const copyBtn = updatesPane.querySelector(".settings-update-copy");
    if (copyBtn) {
      copyBtn.addEventListener("click", async () => {
        const raw = getUpdateState()?.error ?? "unknown error";
        const ok = await copyTextToClipboard(raw);
        copyBtn.innerHTML = icon(ok ? "check" : "close");
        copyBtn.title = ok ? "Copied" : "Copy failed";
        setTimeout(() => {
          copyBtn.innerHTML = icon("copy");
          copyBtn.title = "Copy error to clipboard";
        }, 1500);
      });
    }
  }

  function refreshUpdates() {
    renderUpdateBanner();
    renderUpdatesPane();
  }

  refreshUpdates();

  // --- General tab ----------------------------------------------------------
  const colorInput = root.querySelector(".settings-color");
  const colorText = root.querySelector(".settings-color-text");
  const wheelRadios = [...root.querySelectorAll('input[name="mouseWheelFunction"]')];
  const wheelModifierRadios = [...root.querySelectorAll('input[name="mouseWheelModifier"]')];
  for (const radio of wheelModifierRadios) {
    radio.addEventListener("change", () => {
      state.settings.mouseWheelModifier = radio.value;
    });
  }
  const holdNavRadios = [...root.querySelectorAll('input[name="holdNavigation"]')];
  for (const radio of holdNavRadios) {
    radio.addEventListener("change", () => {
      state.settings.holdNavigation = radio.value;
    });
  }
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

  const zoomAnchorRadios = [...root.querySelectorAll('input[name="zoomAnchor"]')];
  for (const radio of zoomAnchorRadios) {
    radio.addEventListener("change", () => {
      state.settings.zoomAnchor = radio.value;
    });
  }

  const panStepInputs = {
    small: root.querySelector(".settings-pan-small"),
    large: root.querySelector(".settings-pan-large"),
  };
  const panStepKeys = { small: "panStepSmall", large: "panStepLarge" };
  const panStepDefaults = { small: DEFAULT_SETTINGS.panStepSmall, large: DEFAULT_SETTINGS.panStepLarge };
  const panError = root.querySelector(".settings-pan-error");
  function hidePanError() {
    if (panError) panError.hidden = true;
  }
  function showPanError(message) {
    if (!panError) return;
    panError.textContent = message;
    panError.hidden = false;
  }
  for (const kind of ["small", "large"]) {
    const input = panStepInputs[kind];
    const key = panStepKeys[kind];
    const fallback = panStepDefaults[kind];
    const readClamped = (value) => clampPanStep(value === undefined ? Number(input.value) : Number(value), fallback);
    input.addEventListener("input", () => {
      state.settings[key] = readClamped();
      hidePanError(); // editing either field may have resolved the problem — re-check on Apply
    });
    input.addEventListener("change", () => {
      state.settings[key] = readClamped();
      input.value = String(state.settings[key]);
    });
    for (const btn of root.querySelectorAll(`.settings-step-pan-${kind}`)) {
      btn.addEventListener("click", () => {
        const delta = Number(btn.dataset.step) || 0;
        // Start from what the user typed (fall back to the current state when
        // the field is empty or unreadable), step by 10 and clamp to the
        // bounds — staying at an edge is valid, never jumps to a default.
        const raw = input.value.trim();
        const typed = Number(raw);
        const base = raw !== "" && Number.isFinite(typed) ? typed : state.settings[key];
        const next = stepPanStep(base, delta);
        input.value = String(next);
        state.settings[key] = next;
        hidePanError(); // the edit may have resolved the problem — re-check on Apply
      });
    }
  }

  const hideAfterInput = root.querySelector(".settings-hide-after");

  function clampHideAfterSeconds(value) {
    const n = value === undefined ? Number(hideAfterInput.value) : Number(value);
    if (!Number.isFinite(n) || n < HIDE_OVERLAY_AFTER_SECONDS_MIN) return DEFAULT_SETTINGS.hideOverlayAfterSeconds;
    return Math.min(Math.floor(n), HIDE_OVERLAY_AFTER_SECONDS_MAX);
  }

  hideAfterInput.addEventListener("input", () => {
    state.settings.hideOverlayAfterSeconds = clampHideAfterSeconds();
  });
  hideAfterInput.addEventListener("change", () => {
    state.settings.hideOverlayAfterSeconds = clampHideAfterSeconds();
    hideAfterInput.value = String(state.settings.hideOverlayAfterSeconds);
  });
  for (const btn of root.querySelectorAll(".settings-step-hide-after")) {
    btn.addEventListener("click", () => {
      const delta = Number(btn.dataset.step) || 0;
      hideAfterInput.value = String(clampHideAfterSeconds(Number(hideAfterInput.value) + delta));
      state.settings.hideOverlayAfterSeconds = clampHideAfterSeconds();
    });
  }
  const holdOverlayCheckbox = root.querySelector(".settings-hold-overlay");
  holdOverlayCheckbox.addEventListener("change", () => {
    state.settings.holdOverlayWhileHovered = holdOverlayCheckbox.checked;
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
  const expandModeRadios = [...root.querySelectorAll('input[name="folderHandling-expand-mode"]')];
  const replaceRadios = [...root.querySelectorAll('input[name="folderHandling-replace"]')];

  for (const radio of expandModeRadios) {
    radio.addEventListener("change", () => {
      state.settings.folderHandling.expandMode = radio.value;
    });
  }
  for (const radio of replaceRadios) {
    radio.addEventListener("change", () => {
      state.settings.folderHandling.replace = radio.value === "replace";
    });
  }

  // --- Cache tab -----------------------------------------------------------
  // Display units (h/d, mb/gb) are local to the modal — settings store base
  // units (hours, bytes) plus the mode. The stored value is never rounded by
  // display logic; inputs carry up to two decimals so a mid-session unit
  // switch round-trips exactly.
  const cacheLimits = root.querySelector(".settings-cache-limits");
  const cacheModeRadios = [...root.querySelectorAll('input[name="cache-mode"]')];
  const cacheError = root.querySelector(".settings-cache-error");
  const cacheClearBtn = root.querySelector(".settings-clear-cache");
  const cacheClearConfirmBox = root.querySelector(".settings-cache-clear-confirm");
  const cacheClearKeepBtn = cacheClearConfirmBox?.querySelector('[data-action="keep"]');
  const cacheClearConfirmBtn = cacheClearConfirmBox?.querySelector('[data-action="clear"]');
  const cacheInfoLines = [...root.querySelectorAll(".settings-cache-info-line")];
  const cacheDisplayUnits = { thumbnails: {}, full: {} };

  function folderState(folderKey) {
    return state.settings.cachePolicy[folderKey];
  }

  function hideCacheError() {
    if (cacheError) cacheError.hidden = true;
  }

  function showCacheError(message) {
    if (!cacheError) return;
    cacheError.textContent = message;
    cacheError.hidden = false;
  }

  // Derives the initial display unit for a field (same rule as restore).
  function initialCacheDisplayUnit(kind, rawValue) {
    if (rawValue == null || !Number.isFinite(rawValue) || rawValue <= 0) return "unlimited";
    const display = kind === "age" ? ageToDisplay(rawValue) : sizeToDisplay(rawValue);
    return display ? display.unit : "unlimited";
  }

  function displayValueFor(kind, rawValue, unit) {
    if (rawValue == null || !Number.isFinite(rawValue) || rawValue <= 0) return "";
    if (kind === "age") {
      const v = unit === "d" ? rawValue / 24 : rawValue;
      return String(Math.round(v * 100) / 100);
    }
    const v = unit === "gb" ? rawValue / (1024 * 1024 * 1024) : rawValue / (1024 * 1024);
    return String(Math.round(v * 100) / 100);
  }

  function currentUnit(folderKey, kind) {
    const stored = cacheDisplayUnits[folderKey]?.[kind];
    if (stored && stored !== "unlimited") return stored;
    const rawValue = folderState(folderKey)[kind === "age" ? "maxAgeHours" : "maxSizeBytes"];
    const derived = initialCacheDisplayUnit(kind, rawValue);
    // Always return a real unit — "unlimited" is a state, not a display.
    return derived === "unlimited" ? (kind === "age" ? "d" : "mb") : derived;
  }

  function syncCacheInput(folderKey, kind) {
    const folder = root.querySelector(`fieldset[data-folder="${folderKey}"]`);
    const input = folder.querySelector(kind === "age" ? ".settings-cache-age" : ".settings-cache-size");
    const unitSelect = folder.querySelector(kind === "age" ? ".settings-cache-age-unit" : ".settings-cache-size-unit");
    const field = kind === "age" ? "maxAgeHours" : "maxSizeBytes";
    const rawValue = folderState(folderKey)[field];
    let unit = currentUnit(folderKey, kind);
    if (rawValue == null || !Number.isFinite(rawValue) || rawValue <= 0) {
      unit = "unlimited"; // stored as unlimited → display must agree
      input.value = "";
      unitSelect.value = "unlimited";
      input.disabled = true;
    } else {
      unitSelect.value = unit;
      input.disabled = false;
      // Re-render only when the user is not actively typing in this field.
      if (document.activeElement !== input) {
        input.value = displayValueFor(kind, rawValue, unit);
      }
    }
    cacheDisplayUnits[folderKey] = { ...(cacheDisplayUnits[folderKey] ?? {}), [kind]: unit };
  }

  function setCacheField(folderKey, kind, value) {
    folderState(folderKey)[kind === "age" ? "maxAgeHours" : "maxSizeBytes"] = value;
  }

  function onCacheValueInput(folderKey, kind) {
    const folder = root.querySelector(`fieldset[data-folder="${folderKey}"]`);
    const input = folder.querySelector(kind === "age" ? ".settings-cache-age" : ".settings-cache-size");
    const unitSelect = folder.querySelector(kind === "age" ? ".settings-cache-age-unit" : ".settings-cache-size-unit");
    const raw = input.value.trim();
    if (raw === "") { // empty field = unlimited, and the select must agree
      setCacheField(folderKey, kind, null);
      cacheDisplayUnits[folderKey] = { ...(cacheDisplayUnits[folderKey] ?? {}), [kind]: "unlimited" };
      unitSelect.value = "unlimited";
      input.disabled = true;
      hideCacheError();
      return;
    }
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) { // unusable value → treat as unlimited
      setCacheField(folderKey, kind, null);
      cacheDisplayUnits[folderKey] = { ...(cacheDisplayUnits[folderKey] ?? {}), [kind]: "unlimited" };
      unitSelect.value = "unlimited";
      input.disabled = true;
      hideCacheError();
      return;
    }
    // A typed value overrides the "unlimited" display state — a real unit must be active.
    const unit = currentUnit(folderKey, kind); // never "unlimited" after the fix above
    unitSelect.value = unit;
    const value = kind === "age" ? ageFromDisplay(n, unit) : sizeFromDisplay(n, unit);
    setCacheField(folderKey, kind, value);
    cacheDisplayUnits[folderKey] = { ...(cacheDisplayUnits[folderKey] ?? {}), [kind]: unit };
    hideCacheError();
  }

  function onCacheUnitChange(folderKey, kind) {
    const folder = root.querySelector(`fieldset[data-folder="${folderKey}"]`);
    const input = folder.querySelector(kind === "age" ? ".settings-cache-age" : ".settings-cache-size");
    const unitSelect = folder.querySelector(kind === "age" ? ".settings-cache-age-unit" : ".settings-cache-size-unit");
    const unit = unitSelect.value; // explicit choice: 'h'|'d' / 'mb'|'gb' / 'unlimited'
    cacheDisplayUnits[folderKey] = { ...(cacheDisplayUnits[folderKey] ?? {}), [kind]: unit };
    if (unit === "unlimited") {
      setCacheField(folderKey, kind, null);
      input.value = "";
      input.disabled = true;
      hideCacheError();
      return;
    }
    // Switching to a unit: keep the stored value if set, otherwise seed with the app default
    // (7 days / 256 MiB) so switching to a unit never implies "no limit".
    const field = kind === "age" ? "maxAgeHours" : "maxSizeBytes";
    if (folderState(folderKey)[field] == null || !Number.isFinite(Number(folderState(folderKey)[field])) || Number(folderState(folderKey)[field]) <= 0) {
      setCacheField(folderKey, kind, kind === "age" ? 168 : 256 * 1024 * 1024);
    }
    input.disabled = false;
    // Refresh the display to exactly what will be stored (exact in any unit).
    input.value = displayValueFor(kind, folderState(folderKey)[field], unit);
    hideCacheError();
  }

  for (const folderKey of ["thumbnails", "full"]) {
    const folderRoot = root.querySelector(`fieldset[data-folder="${folderKey}"]`);
    for (const kind of ["age", "size"]) {
      const input = folderRoot.querySelector(kind === "age" ? ".settings-cache-age" : ".settings-cache-size");
      const unitSelect = folderRoot.querySelector(kind === "age" ? ".settings-cache-age-unit" : ".settings-cache-size-unit");
      input.addEventListener("input", () => onCacheValueInput(folderKey, kind));
      input.addEventListener("change", () => { onCacheValueInput(folderKey, kind); syncCacheInput(folderKey, kind); });
      unitSelect.addEventListener("change", () => onCacheUnitChange(folderKey, kind));
    }
  }

  // Mode radios: hide the limits section in neverCache mode; switching back to a
  // limited mode restores them (the stored values are kept).
  for (const radio of cacheModeRadios) {
    radio.addEventListener("change", () => {
      state.settings.cachePolicy.mode = radio.value;
      if (cacheLimits) cacheLimits.hidden = radio.value === "neverCache";
      hideCacheError();
    });
  }

  function cacheFolderIsValid(folderKey) {
    const folder = folderState(folderKey);
    const age = Number(folder?.maxAgeHours);
    const size = Number(folder?.maxSizeBytes);
    return (Number.isFinite(age) && age > 0) || (Number.isFinite(size) && size > 0);
  }

  // The small step must stay strictly below the large one — enforced before
  // saving (Apply/OK), like the cache-policy check. The user can always fix it
  // in either field; no silent cross-field mutation is applied here.
  function validatePanStepPair() {
    const small = state.settings.panStepSmall;
    const large = state.settings.panStepLarge;
    if (small < large) {
      hidePanError();
      return true;
    }
    showPanError(`Small pan step (${small} px) must be smaller than the large one (${large} px) — lower small or raise large.`);
    return false;
  }

  function validateCachePolicy() {
    if (state.settings.cachePolicy.mode === "neverCache") return true; // no limits needed
    for (const folderKey of ["thumbnails", "full"]) {
      if (!cacheFolderIsValid(folderKey)) {
        showCacheError(`Set at least one limit for the ${CACHE_FOLDER_LABELS[folderKey]} cache (age or size) — or switch to never cache.`);
        return false;
      }
    }
    hideCacheError();
    return true;
  }

  async function refreshCacheInfo() {
    if (!options.fetchCacheInfo) return; // tests may render without the callback — lines stay "—"
    let info = null;
    try {
      info = await options.fetchCacheInfo();
    } catch {
      return; // keep the previous lines on a transient failure
    }
    for (const line of cacheInfoLines) {
      const folder = line.dataset.folder; // "thumbnails" | "full"
      const label = CACHE_FOLDER_LABELS[folder] ?? folder;
      line.textContent = formatCacheInfoLine(label, info?.[folder]);
    }
  }

  function showCacheClearConfirm() {
    if (cacheClearConfirmBox) cacheClearConfirmBox.hidden = false;
    if (cacheClearKeepBtn) cacheClearKeepBtn.focus();
  }

  function hideCacheClearConfirm() {
    if (cacheClearConfirmBox) cacheClearConfirmBox.hidden = true;
  }

  if (cacheClearBtn) {
    cacheClearBtn.addEventListener("click", () => showCacheClearConfirm());
  }
  if (cacheClearKeepBtn) {
    cacheClearKeepBtn.addEventListener("click", () => hideCacheClearConfirm());
  }
  if (cacheClearConfirmBtn) {
    cacheClearConfirmBtn.addEventListener("click", async () => {
      hideCacheClearConfirm();
      if (options.onClearCache) {
        try { await options.onClearCache(); } catch { /* the callback surfaces errors itself */ }
      }
      await refreshCacheInfo(); // re-read after clearing (best effort)
    });
  }

  // --- Shortcuts tab ---------------------------------------------------------
  const shortcutsList = root.querySelector(".shortcuts-list");
  const resetAllBtn = root.querySelector(".settings-reset-all");
  const resetAllConfirmBox = root.querySelector(".settings-reset-all-confirm");
  const resetAllKeepBtn = resetAllConfirmBox?.querySelector('[data-action="keep"]');
  const resetAllResetBtn = resetAllConfirmBox?.querySelector('[data-action="reset"]');

  function renderShortcuts() {
    // Capture mode cannot survive a re-render — any rebuild (chip removal,
    // per-row reset, tab switch) ends it instead of leaving a stuck, invisible
    // capture behind (PT-24).
    if (capturing) capturing = null;
    shortcutsList.innerHTML = shortcutsMarkup(state, platform);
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
        return `<div class="settings-conflict-line"><strong>${formatBindingForDisplay(c.binding, platform)}</strong> is assigned to ${labels}</div>`;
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
      const cmdId = captureBtn.dataset.command;
      if (capturing === cmdId) {
        // While a row captures, its button reads "Cancel" — click cancels.
        stopCapture(false);
        return;
      }
      startCapture(cmdId);
      return;
    }

    const resetBtn = target.closest(".shortcut-reset");
    if (resetBtn) {
      // Platform-aware defaults (PT-38): Cmd-form on macOS, Ctrl-form else.
      state.shortcuts[resetBtn.dataset.command] = defaultBindingsFor(resetBtn.dataset.command, platform);
      renderShortcuts();
      return;
    }
  });

  function resetAllShortcuts() {
    for (const cmd of COMMANDS) {
      // Platform-aware defaults (PT-38): Cmd-form on macOS, Ctrl-form else.
      state.shortcuts[cmd.id] = defaultBindingsFor(cmd.id, platform);
    }
    renderShortcuts();
  }

  function showResetAllConfirm() {
    // Never leave a key capture half-armed behind the overlay.
    if (capturing) stopCapture(false);
    resetAllConfirmBox.hidden = false;
    if (resetAllKeepBtn) resetAllKeepBtn.focus();
  }

  function hideResetAllConfirm() {
    resetAllConfirmBox.hidden = true;
    // Return focus to the trigger so keyboard users can keep editing.
    if (resetAllBtn) resetAllBtn.focus();
  }

  if (resetAllBtn) {
    resetAllBtn.addEventListener("click", () => showResetAllConfirm());
  }
  if (resetAllKeepBtn) {
    resetAllKeepBtn.addEventListener("click", () => hideResetAllConfirm());
  }
  if (resetAllResetBtn) {
    resetAllResetBtn.addEventListener("click", () => {
      hideResetAllConfirm();
      resetAllShortcuts();
    });
  }

  function startCapture(commandId) {
    // Only one command can capture at a time — cancel any previous capture so
    // its row returns to its normal chips and Record button (PT-24).
    if (capturing) stopCapture(false);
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

  // --- About tab ---------------------------------------------------------------
  // Display-only pane; the links never navigate the webview — every click is
  // handed to the host (onOpenExternal → opener plugin → default browser).
  // Without a callback (e.g. in tests) the click is still prevented, so a
  // stray href can never take the app somewhere.
  for (const link of root.querySelectorAll(".settings-about a[href]")) {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const url = link.getAttribute("href");
      if (url && options.onOpenExternal) options.onOpenExternal(url);
    });
  }

  // --- Keyboard ---------------------------------------------------------------
  function handleKeydown(event) {
    // A modal removed without destroy() stays inert.
    if (!root.isConnected) return;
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
      const binding = bindingFromEvent(event, platform);
      if (!binding) return;
      stopCapture(true, binding);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      if (!resetAllConfirmBox.hidden) {
        hideResetAllConfirm();
        return;
      }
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
  // Listened for on `document`, not on the modal root: on macOS (WKWebView)
  // clicking a button does not focus it — focus falls to <body>, so keys would
  // never bubble through `root` and capture would accept nothing (PT-24). The
  // listener is removed in destroy(); every key inside the modal (capture,
  // Escape) works regardless of where the focus currently is.
  document.addEventListener("keydown", handleKeydown);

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
      return `"${formatBindingForDisplay(c.binding, platform)}" is assigned to ${labels}.`;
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
        if (!validatePanStepPair()) return; // keep the modal open, inline hint shown
        if (!validateCachePolicy()) return; // keep the modal open, inline hint shown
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
        if (!validatePanStepPair()) {
          // Keep the modal open on a pan-step problem — do not close.
          setActiveTab("viewer");
          return;
        }
        if (!validateCachePolicy()) {
          // Keep the modal open on a cache-policy problem — do not close.
          setActiveTab("cache");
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
    document.removeEventListener("keydown", handleKeydown);
    root.remove();
  }

  return {
    destroy,
    getSettings,
    getShortcuts,
    setActiveTab,
    /** Re-renders the update banner + Updates pane from the live state (PT-5). */
    refreshUpdates,
  };
}
