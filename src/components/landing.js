// Landing screen: dark, full-window empty state with an "Open files" button
// and an "Open folder" button side by side, an "OR" divider and a drag & drop
// hint.
// Rendered by main.js when no images are loaded; the callbacks wire the
// buttons to the app's open flow. The top-right corner holds a fullscreen
// toggle, a theme quick-cycle button and the settings button.

import { themeIcon, themeButtonLabel } from "../settings.js";
import { icon } from "../icons.js";
// PT-38: modifier-key naming in the button tooltips (Cmd on macOS, Ctrl else).
import { primaryModifierName } from "../platform.js";
// The landing hero is fixed brand art (the app icon design, light + dark
// variants) — imported directly rather than registered in icons.js, like the
// app icon in the title bar. Exactly one variant is shown per theme (CSS).
import heroDarkMarkup from "../assets/icons/landing-hero-dark.svg?raw";
import heroLightMarkup from "../assets/icons/landing-hero-light.svg?raw";

/** Markup for the landing screen (pure, testable). `platform` (PT-38) names
 *  the primary modifier in the button tooltips — Cmd on macOS, Ctrl else. */
export function landingMarkup(theme = "system", fullscreen = false, platform) {
  const mod = primaryModifierName(platform);
  return `
    <main class="landing">
      <div class="landing-topbar">
        <button class="landing-fullscreen" type="button" aria-pressed="${fullscreen}" aria-label="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"}" title="${fullscreen ? "Exit fullscreen" : "Toggle fullscreen"} (F / ${mod}+F)">${icon(fullscreen ? "exit-fullscreen" : "fullscreen")}</button>
        <button class="landing-theme" type="button" aria-label="${themeButtonLabel(theme)}" title="${themeButtonLabel(theme)}">${themeIcon(theme)}</button>
        <button class="landing-settings" type="button" aria-label="Settings" title="Settings (${mod}+,)">${icon("settings")}</button>
      </div>
      <div class="landing-icon">${heroDarkMarkup}${heroLightMarkup}</div>
      <div class="landing-actions">
        <button class="landing-open" type="button">Open files</button>
        <button class="landing-open-folder" type="button">Open folder</button>
      </div>
      <div class="landing-divider" aria-hidden="true"><span>OR</span></div>
      <p class="landing-drop">${icon("drop-hint")}<span>Drag &amp; Drop photos or folders here.</span></p>
    </main>
  `;
}

/**
 * Renders the landing screen into `root` and wires the buttons.
 *
 * Options:
 * - `onOpen`: called when the primary Open button is clicked.
 * - `onOpenFolder`: called when the "Open folder" button is clicked.
 * - `onSettings`: called when the settings button is clicked.
 * - `onToggleTheme`: called when the theme quick-cycle button is clicked.
 * - `onToggleFullscreen`: called when the fullscreen button is clicked.
 * - `theme`: the theme shown on the quick-cycle button (default "system").
 * - `platform`: the OS family ("macos" | "linux" | "windows", PT-38) — the
 *   button tooltips name the primary modifier accordingly (Cmd on macOS,
 *   Ctrl elsewhere). Omit for the non-macOS naming.
 * - `fullscreen`: whether the window is currently in fullscreen (default
 *   false) — drives the fullscreen button's icon and label.
 *
 * Returns an API: `setTheme(theme)` and `setFullscreen(on)` update the
 * quick-cycle and fullscreen buttons.
 */
export function renderLanding(root, { onOpen, onOpenFolder, onSettings, onToggleTheme, onToggleFullscreen, theme = "system", platform, fullscreen = false } = {}) {
  if (!root) {
    throw new Error("Missing #app root element");
  }
  // PT-38: the primary-modifier name for the tooltips (Cmd on macOS, Ctrl
  // elsewhere) — resolved once per landing render.
  const mod = primaryModifierName(platform);
  root.innerHTML = landingMarkup(theme, fullscreen, platform);
  const openBtn = root.querySelector(".landing-open");
  if (openBtn && onOpen) {
    openBtn.addEventListener("click", onOpen);
  }
  const folderBtn = root.querySelector(".landing-open-folder");
  if (folderBtn && onOpenFolder) {
    folderBtn.addEventListener("click", onOpenFolder);
  }
  const settingsBtn = root.querySelector(".landing-settings");
  if (settingsBtn && onSettings) {
    settingsBtn.addEventListener("click", onSettings);
  }
  const themeBtn = root.querySelector(".landing-theme");
  if (themeBtn && onToggleTheme) {
    themeBtn.addEventListener("click", onToggleTheme);
  }
  const fullscreenBtn = root.querySelector(".landing-fullscreen");
  if (fullscreenBtn && onToggleFullscreen) {
    fullscreenBtn.addEventListener("click", onToggleFullscreen);
  }
  return {
    /** Reflects a new theme on the quick-cycle button. */
    setTheme(nextTheme) {
      if (!themeBtn) return;
      themeBtn.innerHTML = themeIcon(nextTheme);
      const label = themeButtonLabel(nextTheme);
      themeBtn.setAttribute("aria-label", label);
      themeBtn.setAttribute("title", label);
    },
    /** Reflects the fullscreen state on the fullscreen button. */
    setFullscreen(next) {
      if (!fullscreenBtn) return;
      const active = Boolean(next);
      fullscreenBtn.innerHTML = icon(active ? "exit-fullscreen" : "fullscreen");
      fullscreenBtn.setAttribute("aria-pressed", String(active));
      fullscreenBtn.setAttribute("aria-label", active ? "Exit fullscreen" : "Toggle fullscreen");
      fullscreenBtn.title = `${active ? "Exit fullscreen" : "Toggle fullscreen"} (F / ${mod}+F)`;
    },
    /** Toggles the update-available red dot on the settings button (PT-5) —
     *  a CSS state class; the SVG icon itself is never modified. */
    setUpdateBadge(on) {
      if (!settingsBtn) return;
      settingsBtn.classList.toggle("has-update", Boolean(on));
    },
  };
}
