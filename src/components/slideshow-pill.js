// Slideshow-mode activity bar: a floating pill (bottom center) with play/pause,
// order toggle, repeat toggle, an upward transition menu and an exit button.
//
// In slideshow mode the browsing chrome is hidden; this pill is the only
// interactive chrome. Clicking it (or any overlay) never advances the image —
// only the engine does. The pill follows the same visibility rules as the
// other chrome: it shows on mouse movement and hides after the idle timeout
// or when the pointer leaves the window (via the `overlay-visible` class on
// the viewer root, see src/style.css). This module only owns the markup and
// the wiring.

import { icon } from "../icons.js";
import { SLIDESHOW_TRANSITIONS, transitionLabel } from "../settings.js";

const ORDER_LABEL = { sequential: "Sequential", random: "Random" };
const REPEAT_LABEL = { once: "Once", endless: "Endless" };

/**
 * Builds the slideshow pill inside `viewerRoot`.
 *
 * Options:
 * - `onTogglePlay`: called when the play/pause button is clicked.
 * - `onToggleOrder`: called when the order button is clicked.
 * - `onToggleRepeat`: called when the repeat button is clicked.
 * - `onSelectTransition(value)`: called with the chosen transition value when
 *   a menu item is selected.
 * - `onExit`: called when the exit button is clicked.
 *
 * Returns `{ setState({ playing, order, repeat, transition }), destroy() }`.
 */
export function createSlideshowPill(
  viewerRoot,
  { onTogglePlay, onToggleOrder, onToggleRepeat, onSelectTransition, onExit } = {},
) {
  if (!viewerRoot) throw new Error("Missing viewer root element");

  const pill = document.createElement("div");
  pill.className = "viewer-slideshow-pill";
  pill.setAttribute("role", "toolbar");
  pill.setAttribute("aria-label", "Slideshow controls");
  pill.innerHTML = `
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-play" type="button" aria-pressed="false" aria-label="Play slideshow" title="Play slideshow">${icon("play")}</button>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-order" type="button" aria-label="Toggle order" title="Toggle order">Sequential</button>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-repeat" type="button" aria-label="Toggle repeat" title="Toggle repeat">Once</button>
    <div class="viewer-slideshow-pill-transition-wrap">
      <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-transition" type="button" aria-haspopup="menu" aria-expanded="false" aria-label="Transition: Simple" title="Transition: Simple">
        <span class="viewer-slideshow-pill-transition-label">Simple</span>
        <span class="viewer-slideshow-pill-transition-chevron" aria-hidden="true">${icon("chevron-up")}</span>
      </button>
      <ul class="viewer-slideshow-pill-transition-menu" role="menu" aria-label="Transition" hidden>
        ${SLIDESHOW_TRANSITIONS.map((t) => `<li role="none"><button class="viewer-slideshow-pill-transition-item" type="button" role="menuitem" data-value="${t.value}" aria-checked="${t.value === "simple"}">${t.label}</button></li>`).join("")}
      </ul>
    </div>
    <span class="viewer-slideshow-pill-divider" aria-hidden="true"></span>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-exit" type="button" aria-label="Exit slideshow" title="Exit slideshow (Esc)">${icon("close")}</button>
  `;
  viewerRoot.appendChild(pill);

  const playBtn = pill.querySelector(".viewer-slideshow-pill-play");
  const orderBtn = pill.querySelector(".viewer-slideshow-pill-order");
  const repeatBtn = pill.querySelector(".viewer-slideshow-pill-repeat");
  const transitionWrap = pill.querySelector(".viewer-slideshow-pill-transition-wrap");
  const transitionBtn = pill.querySelector(".viewer-slideshow-pill-transition");
  const transitionLabelEl = pill.querySelector(".viewer-slideshow-pill-transition-label");
  const transitionMenu = pill.querySelector(".viewer-slideshow-pill-transition-menu");
  const transitionItems = [...pill.querySelectorAll(".viewer-slideshow-pill-transition-item")];
  const exitBtn = pill.querySelector(".viewer-slideshow-pill-exit");

  playBtn.addEventListener("click", () => {
    if (onTogglePlay) onTogglePlay();
  });
  orderBtn.addEventListener("click", () => {
    if (onToggleOrder) onToggleOrder();
  });
  repeatBtn.addEventListener("click", () => {
    if (onToggleRepeat) onToggleRepeat();
  });
  // --- Transition menu (opens upward) -------------------------------------
  let menuOpen = false;
  let currentTransition = "simple";

  function openMenu() {
    menuOpen = true;
    // Keep the pill visible even when the idle timer hides the chrome.
    viewerRoot.classList.add("pill-menu-open");
    transitionMenu.hidden = false;
    transitionBtn.setAttribute("aria-expanded", "true");
    document.addEventListener("pointerdown", onOutsidePointerDown, true);
    const current = transitionItems.find((i) => i.dataset.value === currentTransition);
    (current ?? transitionItems[0]).focus();
  }

  function closeMenu({ focusTrigger = true } = {}) {
    if (!menuOpen) return;
    menuOpen = false;
    viewerRoot.classList.remove("pill-menu-open");
    transitionMenu.hidden = true;
    transitionBtn.setAttribute("aria-expanded", "false");
    document.removeEventListener("pointerdown", onOutsidePointerDown, true);
    if (focusTrigger && !transitionWrap.contains(document.activeElement)) {
      transitionBtn.focus();
    }
  }

  function onOutsidePointerDown(event) {
    if (!transitionWrap.contains(event.target)) closeMenu();
  }

  function selectTransition(value) {
    const next = SLIDESHOW_TRANSITIONS.some((t) => t.value === value) ? value : "simple";
    closeMenu();
    if (onSelectTransition) onSelectTransition(next);
  }

  transitionBtn.addEventListener("click", () => {
    if (menuOpen) closeMenu();
    else openMenu();
  });

  for (const item of transitionItems) {
    item.addEventListener("click", () => selectTransition(item.dataset.value));
  }

  transitionWrap.addEventListener("keydown", (event) => {
    if (!menuOpen) return;
    const items = transitionItems;
    const idx = items.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.preventDefault();
      closeMenu();
      transitionBtn.focus();
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      (items[idx + 1] ?? items[0]).focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      (items[idx - 1] ?? items[items.length - 1]).focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (event.key === "Tab") {
      // Let focus move on — the menu closes as focus leaves it.
      closeMenu({ focusTrigger: false });
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const active = document.activeElement;
      if (active && active.dataset && active.dataset.value) {
        selectTransition(active.dataset.value);
      }
    }
  });
  exitBtn.addEventListener("click", () => {
    if (onExit) onExit();
  });

  function setState({ playing = false, order = "sequential", repeat = "once", transition = "simple" } = {}) {
    const isPlaying = Boolean(playing);
    playBtn.setAttribute("aria-pressed", String(isPlaying));
    playBtn.classList.toggle("active", isPlaying);
    playBtn.innerHTML = isPlaying ? icon("pause") : icon("play");
    const playLabel = isPlaying ? "Pause slideshow" : "Play slideshow";
    playBtn.setAttribute("aria-label", playLabel);
    playBtn.title = playLabel;

    const orderLabel = ORDER_LABEL[order] ?? "Sequential";
    orderBtn.textContent = orderLabel;
    orderBtn.setAttribute("aria-label", `Order: ${orderLabel} — activate to toggle`);
    orderBtn.title = `Order: ${orderLabel} — click to toggle`;

    const repeatLabel = REPEAT_LABEL[repeat] ?? "Once";
    repeatBtn.textContent = repeatLabel;
    repeatBtn.setAttribute("aria-label", `Repeat: ${repeatLabel} — activate to toggle`);
    repeatBtn.title = `Repeat: ${repeatLabel} — click to toggle`;

    const transitionName = transitionLabel(transition);
    currentTransition = SLIDESHOW_TRANSITIONS.some((t) => t.value === transition) ? transition : "simple";
    transitionLabelEl.textContent = transitionName;
    transitionBtn.setAttribute("aria-label", `Transition: ${transitionName}`);
    transitionBtn.title = `Transition: ${transitionName}`;
    for (const item of transitionItems) {
      item.setAttribute("aria-checked", String(item.dataset.value === currentTransition));
    }
  }

  return {
    setState,
    destroy() {
      closeMenu({ focusTrigger: false });
      pill.remove();
    },
  };
}
