// UI icons — the single source of truth for every icon in the app.
//
// Icons live as SVG files in src/assets/icons/*.svg and are imported as raw
// markup (Vite's `?raw` query), so the built app inlines the markup with no
// extra requests and no asset-protocol dependency. Every icon carries a
// stable `data-icon="<name>"` marker on the root <svg> — tests and consumers
// should assert on that marker, never on glyph codepoints.
//
// Never use font glyphs for icons: glyphs render with inconsistent vertical
// metrics across platforms (the half-filled-circle bug) and can't be aligned
// reliably. If a new icon is needed, add the SVG file and register it in
// ICONS — the pre-commit hook blocks the migrated icon glyphs.

import lightMarkup from "./assets/icons/light.svg?raw";
import darkMarkup from "./assets/icons/dark.svg?raw";
import systemMarkup from "./assets/icons/system.svg?raw";
import settingsMarkup from "./assets/icons/settings.svg?raw";
import playMarkup from "./assets/icons/play.svg?raw";
import pauseMarkup from "./assets/icons/pause.svg?raw";
import prevMarkup from "./assets/icons/prev.svg?raw";
import nextMarkup from "./assets/icons/next.svg?raw";
import fullscreenMarkup from "./assets/icons/fullscreen.svg?raw";
import exitFullscreenMarkup from "./assets/icons/exit-fullscreen.svg?raw";
import closeMarkup from "./assets/icons/close.svg?raw";
import minusMarkup from "./assets/icons/minus.svg?raw";
import plusMarkup from "./assets/icons/plus.svg?raw";
import dropHintMarkup from "./assets/icons/drop-hint.svg?raw";
import homeMarkup from "./assets/icons/home.svg?raw";
import chevronUpMarkup from "./assets/icons/chevron-up.svg?raw";
import chevronDownMarkup from "./assets/icons/chevron-down.svg?raw";
import windowMaximizeMarkup from "./assets/icons/window-maximize.svg?raw";
import windowRestoreMarkup from "./assets/icons/window-restore.svg?raw";
import spinnerMarkup from "./assets/icons/spinner.svg?raw";
import githubMarkup from "./assets/icons/github.svg?raw";
import lifebuoyMarkup from "./assets/icons/lifebuoy.svg?raw";
import kofiMarkup from "./assets/icons/kofi.svg?raw";
import copyMarkup from "./assets/icons/copy.svg?raw";
import checkMarkup from "./assets/icons/check.svg?raw";

/** Name → raw SVG markup. Frozen — do not mutate at runtime. */
export const ICONS = Object.freeze({
  light: lightMarkup,
  dark: darkMarkup,
  system: systemMarkup,
  settings: settingsMarkup,
  play: playMarkup,
  pause: pauseMarkup,
  prev: prevMarkup,
  next: nextMarkup,
  fullscreen: fullscreenMarkup,
  "exit-fullscreen": exitFullscreenMarkup,
  close: closeMarkup,
  minus: minusMarkup,
  plus: plusMarkup,
  "drop-hint": dropHintMarkup,
  home: homeMarkup,
  "chevron-up": chevronUpMarkup,
  "chevron-down": chevronDownMarkup,
  "window-maximize": windowMaximizeMarkup,
  "window-restore": windowRestoreMarkup,
  spinner: spinnerMarkup,
  github: githubMarkup,
  lifebuoy: lifebuoyMarkup,
  kofi: kofiMarkup,
  copy: copyMarkup,
  check: checkMarkup,
});

/**
 * Returns the raw SVG markup for `name`, or an empty string for unknown
 * names (never throws — markup context).
 */
export function icon(name) {
  return ICONS[name] ?? "";
}
