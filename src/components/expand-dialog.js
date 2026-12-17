// PT-14 "Ask" dialog: the one-shot confirmation shown when a single image
// could open its whole folder (settings: `folderHandling.expandMode =
// "ask"`).
//
// Promise-based by design — it is a question, not a settings surface:
// `askExpandFolder({ folderName, count })` resolves to "no" | "yes" |
// "yes-recursive" (or "superseded" when a newer open cancels it — see
// `cancelExpandDialog`) and then removes itself from the DOM.
//
// Keyboard (explicit capture-phase handlers — deterministic on every
// platform, unlike native button activation):
// - Enter → the focused button (the positive answer is pre-focused, so the
//   common path is one key)
// - Left/Right → move the selection between the buttons, wrapping at both
//   ends (matching the app's image navigation); Enter then activates the
//   focused one (D10)
// - Esc → "no"
// - Tab / Shift+Tab cycle the buttons — trapped to the dialog (D11), never
//   the app's focus order behind it
// - Backdrop click → "no" (matches the settings modal's cancel-on-backdrop)

const CHOICES = Object.freeze(["no", "yes", "yes-recursive"]);

// Internal resolution value: the dialog was cancelled because a newer open
// superseded it (D8). Not a user choice — never rendered as a button.
const SUPERSEDED = "superseded";

// The one dialog currently on screen (at most one — a new open supersedes
// the previous one via `cancelExpandDialog`). `finish` is the dialog's
// resolve-once handler; `cancelExpandDialog` calls it with SUPERSEDED.
let activeDialog = null;

/** True while an Ask dialog is on screen (main.js's keydown guard). */
export function isExpandDialogOpen() {
  return activeDialog !== null;
}

/**
 * Cancels the open Ask dialog, if any (D8): a newer open makes its question
 * moot. The pending promise resolves "superseded" so the superseded open can
 * abort cleanly — the caller must not fall through to its own plain open.
 */
export function cancelExpandDialog() {
  const dialog = activeDialog;
  if (!dialog) return;
  activeDialog = null;
  dialog.finish(SUPERSEDED);
}

/**
 * The dialog body text — exported for tests. Pluralization-safe.
 *
 * - default: the folder's image count; when `subfolderCount > 0` the
 *   sub-folder count is mentioned as well (D7).
 * - `subfolderOnly` (D6 edge case): the folder holds no other images, but
 *   its sub-folders do — `count` is the sub-folders' image count (excluding
 *   the already-opened one), and the wording matches the two-choice variant.
 */
export function expandDialogText({ folderName = "", count = 0, subfolderCount = 0, subfolderOnly = false } = {}) {
  const n = Number.isFinite(Number(count)) ? Number(count) : 0;
  const sub = Number.isFinite(Number(subfolderCount)) ? Number(subfolderCount) : 0;
  const plural = n === 1 ? "image" : "images";
  if (subfolderOnly) {
    return `The folder "${folderName}" has no other images itself, but its sub-folders contain ${n} ${plural}. Open them too?`;
  }
  if (sub > 0) {
    return `The folder "${folderName}" contains ${n} ${plural}, and its sub-folders contain ${sub} more. Open the folder's images, or everything?`;
  }
  return `The folder "${folderName}" contains ${n} ${plural}. Open all of them?`;
}

/**
 * Shows the expand dialog and resolves the user's choice. Mounts into `root`
 * (default: `document.body`) as a fixed overlay; the overlay removes itself
 * when the choice is made. A second resolution attempt (e.g. a late click
 * after Esc already resolved) is ignored.
 *
 * Variants (data-driven button set — D6/D7):
 * - default with `subfolderCount > 0`: "No / Yes / Yes (recursive)" — the
 *   text also mentions the sub-folder count.
 * - default with `subfolderCount <= 0`: "No / Yes" — a recursive option
 *   would open exactly what "Yes" opens, so it is not offered.
 * - `subfolderOnly`: "No / Yes (recursive)" — the folder holds nothing else,
 *   so a plain "Yes" would be a no-op; only the recursive choice is offered.
 *
 * In all variants the positive answer is pre-focused: Enter accepts it,
 * Left/Right move the selection (Enter activates the focused button),
 * Esc resolves "no".
 */
export function askExpandFolder({ folderName = "", count = 0, subfolderCount = 0, subfolderOnly = false } = {}, root = document.body) {
  return new Promise((resolve) => {
    let settled = false;

    // The recursive option is only meaningful when sub-folders actually hold
    // images — otherwise "Yes (recursive)" duplicates "Yes" (D7).
    const offerRecursive = subfolderOnly || Number(subfolderCount) > 0;

    const button = (choice, label, primary) =>
      `<button type="button" class="${primary ? "btn-primary" : "btn-secondary"}" data-choice="${choice}">${label}</button>`;
    let buttons;
    if (subfolderOnly) {
      buttons = button("no", "No", false) + button("yes-recursive", "Yes (recursive)", true);
    } else if (offerRecursive) {
      // Explicit labels (D7): with both counts known, a bare "Yes" would be
      // ambiguous — the text asks "the folder's images, or everything?" and
      // the buttons answer exactly that.
      buttons =
        button("no", "No", false) +
        button("yes", "Yes (folder only)", true) +
        button("yes-recursive", "Yes (everything)", false);
    } else {
      buttons = button("no", "No", false) + button("yes", "Yes", true);
    }

    const wrap = document.createElement("div");
    wrap.className = "expand-dialog-backdrop";
    wrap.innerHTML = `
      <div class="expand-dialog" role="alertdialog" aria-modal="true" aria-labelledby="expand-dialog-title" aria-describedby="expand-dialog-text">
        <p class="expand-dialog-title" id="expand-dialog-title">${
          subfolderOnly ? "Open images from sub-folders?" : "Open all images?"
        }</p>
        <p class="expand-dialog-text" id="expand-dialog-text"></p>
        <div class="expand-dialog-actions">${buttons}</div>
      </div>`;
    // The folder name comes from the filesystem — set it as text, never as
    // markup (a folder name may contain HTML-special characters).
    wrap.querySelector(".expand-dialog-text").textContent = expandDialogText({
      folderName,
      count,
      subfolderCount,
      subfolderOnly,
    });

    function onKeydown(event) {
      if (event.key === "Enter") {
        // Enter activates the focused button (standard dialog semantics);
        // when focus is outside the dialog it accepts the preselected
        // positive answer instead.
        const active = document.activeElement;
        const focusedChoice = active && wrap.contains(active) ? active.dataset?.choice : null;
        const fallback = subfolderOnly ? "yes-recursive" : "yes";
        event.preventDefault();
        event.stopPropagation();
        finish(focusedChoice && CHOICES.includes(focusedChoice) ? focusedChoice : fallback);
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finish("no");
      } else if (
        event.key === "ArrowLeft" ||
        event.key === "ArrowRight" ||
        event.key === "Tab"
      ) {
        // Move the selection between the buttons (D10): arrows, and
        // Tab/Shift+Tab — Tab is trapped here (D11) so it cycles the
        // dialog's buttons instead of walking the whole app's focus order
        // (titlebar, viewer chrome, thumbnail strip). Wraps at both ends,
        // matching the app's image navigation.
        const buttons = [...wrap.querySelectorAll("[data-choice]")];
        if (buttons.length === 0) return;
        const active = document.activeElement;
        const current = buttons.indexOf(active);
        let delta;
        if (event.key === "Tab") delta = event.shiftKey ? -1 : 1;
        else delta = event.key === "ArrowRight" ? 1 : -1;
        const from = current === -1 ? 0 : current;
        event.preventDefault();
        event.stopPropagation();
        buttons[(from + delta + buttons.length) % buttons.length].focus();
      }
    }

    function finish(choice) {
      if (settled) return;
      if (choice !== SUPERSEDED && !CHOICES.includes(choice)) return;
      settled = true;
      // Only this dialog clears the active slot — a superseded dialog must
      // never unregister a newer one.
      if (activeDialog && activeDialog.finish === finish) activeDialog = null;
      document.removeEventListener("keydown", onKeydown, true);
      wrap.remove();
      resolve(choice);
    }

    for (const b of wrap.querySelectorAll("[data-choice]")) {
      b.addEventListener("click", () => finish(b.dataset.choice));
    }
    // A click on the backdrop itself (not the panel) means "no".
    wrap.addEventListener("click", (event) => {
      if (event.target === wrap) finish("no");
    });

    root.appendChild(wrap);
    document.addEventListener("keydown", onKeydown, true);
    // This dialog is the active one — a newer open supersedes it (D8).
    activeDialog = { finish };
    // The positive answer is preselected — Enter accepts it without a click.
    wrap.querySelector(`[data-choice="${subfolderOnly ? "yes-recursive" : "yes"}"]`).focus();
  });
}
