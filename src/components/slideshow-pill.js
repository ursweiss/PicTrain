// Slideshow-mode activity bar: a floating pill (bottom center) with play/pause,
// order toggle, repeat toggle and an exit button.
//
// In slideshow mode the browsing chrome is hidden; this pill is the only
// interactive chrome. Clicking it (or any overlay) never advances the image —
// only the engine does. It is shown/hidden via the `slideshow-mode` class on
// the viewer root (see src/style.css); this module only owns the markup and
// the wiring.

const ORDER_LABEL = { sequential: "Sequential", random: "Random" };
const REPEAT_LABEL = { once: "Once", endless: "Endless" };

/**
 * Builds the slideshow pill inside `viewerRoot`.
 *
 * Options:
 * - `onTogglePlay`: called when the play/pause button is clicked.
 * - `onToggleOrder`: called when the order button is clicked.
 * - `onToggleRepeat`: called when the repeat button is clicked.
 * - `onExit`: called when the exit button is clicked.
 *
 * Returns `{ setState({ playing, order, repeat }), destroy() }`.
 */
export function createSlideshowPill(
  viewerRoot,
  { onTogglePlay, onToggleOrder, onToggleRepeat, onExit } = {},
) {
  if (!viewerRoot) throw new Error("Missing viewer root element");

  const pill = document.createElement("div");
  pill.className = "viewer-slideshow-pill";
  pill.setAttribute("role", "toolbar");
  pill.setAttribute("aria-label", "Slideshow controls");
  pill.innerHTML = `
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-play" type="button" aria-pressed="false" aria-label="Play slideshow" title="Play slideshow">&#9654;</button>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-order" type="button" aria-label="Toggle order" title="Toggle order">Sequential</button>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-repeat" type="button" aria-label="Toggle repeat" title="Toggle repeat">Once</button>
    <span class="viewer-slideshow-pill-divider" aria-hidden="true"></span>
    <button class="viewer-slideshow-pill-btn viewer-slideshow-pill-exit" type="button" aria-label="Exit slideshow" title="Exit slideshow (Esc)">&times;</button>
  `;
  viewerRoot.appendChild(pill);

  const playBtn = pill.querySelector(".viewer-slideshow-pill-play");
  const orderBtn = pill.querySelector(".viewer-slideshow-pill-order");
  const repeatBtn = pill.querySelector(".viewer-slideshow-pill-repeat");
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
  exitBtn.addEventListener("click", () => {
    if (onExit) onExit();
  });

  function setState({ playing = false, order = "sequential", repeat = "once" } = {}) {
    const isPlaying = Boolean(playing);
    playBtn.setAttribute("aria-pressed", String(isPlaying));
    playBtn.classList.toggle("active", isPlaying);
    playBtn.innerHTML = isPlaying ? "&#10074;&#10074;" : "&#9654;";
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
  }

  return {
    setState,
    destroy() {
      pill.remove();
    },
  };
}
