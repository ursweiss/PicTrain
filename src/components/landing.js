// Landing screen: dark, full-window empty state with an Open button, an "OR"
// divider and a drag & drop hint. Rendered by main.js when no images are
// loaded; the callbacks wire the buttons to the app's open flow.

const LANDING_ICON = `
  <svg viewBox="0 0 120 120" width="104" height="104" fill="none"
       stroke="currentColor" stroke-width="5" stroke-linecap="round"
       stroke-linejoin="round" aria-hidden="true">
    <rect x="16" y="26" width="68" height="52" rx="7" opacity="0.45" transform="rotate(-7 50 52)" />
    <rect x="30" y="36" width="72" height="54" rx="7" />
    <path d="M38 80 L54 62 L66 74 L78 58" />
    <circle cx="82" cy="66" r="16" />
    <line x1="93" y1="77" x2="104" y2="88" />
  </svg>
`;

const DROP_ICON = `
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none"
       stroke="currentColor" stroke-width="1.8" stroke-linecap="round"
       stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <circle cx="8.5" cy="10" r="1.5" />
    <path d="M3 16 l5.5-4.5 4 3.5 3-2.5 5.5 4" />
  </svg>
`;

/** Markup for the landing screen (pure, testable). */
export function landingMarkup() {
  return `
    <main class="landing">
      <button class="landing-settings" type="button" aria-label="Settings" title="Settings (Ctrl/Cmd+,)">&#9881;</button>
      <div class="landing-icon">${LANDING_ICON}</div>
      <button class="landing-open" type="button">Open</button>
      <div class="landing-divider" aria-hidden="true"><span>OR</span></div>
      <p class="landing-drop">${DROP_ICON}<span>Drag &amp; Drop photo here.</span></p>
      <button class="landing-open-folder" type="button">Open folder&hellip;</button>
    </main>
  `;
}

/**
 * Renders the landing screen into `root` and wires the Open buttons.
 *
 * Options:
 * - `onOpen`: called when the primary Open button is clicked.
 * - `onOpenFolder`: called when the "Open folder…" button is clicked.
 * - `onSettings`: called when the settings button is clicked.
 */
export function renderLanding(root, { onOpen, onOpenFolder, onSettings } = {}) {
  if (!root) {
    throw new Error("Missing #app root element");
  }
  root.innerHTML = landingMarkup();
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
}
