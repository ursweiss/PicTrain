# Keyboard Shortcuts

PicTrain is fully keyboard-driven. Every command can be bound to one or more
keys (multiple bindings per command), and every binding is customizable in
**Settings → Shortcuts**.

## Binding format

Bindings are stored as lowercase strings, modifiers in canonical order:

```
<modifier>+<modifier>+<key>
```

- Modifiers: `ctrl` (or `cmd` / `meta` / `super` — all mean the *primary
  modifier*: Ctrl on Linux/Windows, Cmd on macOS), `shift`, `alt`.
- Key: a single character (`f`, `0`, `,`, `+`, …) or a named key
  (`space`, `escape`, `arrowleft`, `home`, `end`, `pageup`, `f1`–`f12`, …).

Examples: `ctrl+shift+f`, `f11`, `space`, `ctrl+,`, `ctrl+-`.

## Default bindings

| Command | Default binding |
| --- | --- |
| Previous image | `←` (ArrowLeft), `↑` (ArrowUp) |
| Next image | `→` (ArrowRight), `↓` (ArrowDown) |
| First image | `Home` |
| Last image | `End` |
| Zoom in | `+`, `Ctrl/Cmd+=` |
| Zoom out | `-`, `Ctrl/Cmd+-` |
| Zoom fit | `0` |
| Zoom to 100% | `9` |
| Toggle fit/original zoom | `.` |
| Pan left (small step) | `Ctrl/Cmd+←` |
| Pan right (small step) | `Ctrl/Cmd+→` |
| Pan up (small step) | `Ctrl/Cmd+↑` |
| Pan down (small step) | `Ctrl/Cmd+↓` |
| Pan left (large step) | `Shift+←` |
| Pan right (large step) | `Shift+→` |
| Pan up (large step) | `Shift+↑` |
| Pan down (large step) | `Shift+↓` |
| Toggle fullscreen | `F`, `Ctrl/Cmd+F` |
| Toggle slideshow | `S`, `Ctrl/Cmd+S`, `Space` |
| Toggle thumbnails | `T`, `Ctrl/Cmd+T` |
| Open / import files | `Ctrl/Cmd+O` |
| Open / import folder | `Ctrl/Cmd+Shift+O` |
| Settings | `Ctrl/Cmd+,` |
| Unload images | `Ctrl/Cmd+Backspace` |
| Quit | `Ctrl/Cmd+Q` |

The toggle fit/original zoom shortcut switches between the two anchor zoom
levels: at **fit** it goes to **original** (100%) and back; anywhere else
(zoomed in or out) it switches to **fit** first. Both anchor levels are
detectable by the rendered scale, so a manually stepped zoom that lands at
100% also toggles back to fit.

Defaults can be changed per command (or globally) in Settings → Shortcuts,
where each command lists its bindings, a **Record** button captures the next
keypress, and bindings shared by two commands are flagged as conflicts.

## Pan shortcuts (Ctrl/Shift+Arrow)

The pan commands move the **visible region** toward that direction (the image
content shifts opposite — like standard scrolling): Ctrl+← shows more of the
image's left part, Ctrl+→ shows more of its right part (and same for ↑/↓).
Small steps are Ctrl+Arrow; large steps are Shift+Arrow, with the step sizes
configurable in Settings → General (small and large separately). Pan is clamped
so no image edge can appear inside the window when it overflows; in slideshow mode (always fitted) they are inert. Each arrow
direction is a separate command, so every binding is configurable independently.

## Caveats

- **OS-reserved keys cannot be captured reliably.** Global OS shortcuts are
  handled by the operating system before the app sees them (e.g. `F11`
  fullscreen on some desktops, `Ctrl+Alt+Delete`, `Super`/Windows key
  combos, `Alt+Tab`). Do not rely on binding those — they may never reach
  the app. Prefer plain keys and modifier combos that the OS does not reserve.
- The binding for a key that is held by the OS (e.g. `Ctrl+Alt+Delete`) will
  never fire — capture-mode shows the keys you press, but the OS may
  intercept them first.
- Focused buttons keep their native behavior: pressing `Space` on a focused
  button activates it instead of toggling the slideshow.
- The shortcuts engine replaces the fixed Phase 1 defaults; the keydown
  handler is `src/main.js` and the engine is `src/shortcuts.js`.

## Unloading the images

`Ctrl/Cmd+Backspace` unloads all images and falls back to the landing page —
the home button in the viewer's top-right corner does the same. The command
is inert on the landing page (nothing to unload) and inert in slideshow mode
(the browsing chrome, and the home button, are hidden there — use `Escape`
first to exit slideshow mode, then `Ctrl/Cmd+Backspace`). The thumbnail disk
cache is kept — it is shared and intentional.

## Slideshow mode

`S`, `Ctrl/Cmd+S` or `Space` toggles the slideshow: entering slideshow mode hides the browsing
chrome (thumbnail strip, arrows, bottom bar and activity bar) and shows a
floating pill with play/pause, order and repeat toggles. Like the rest of the
chrome, the pill shows on mouse movement and hides after the idle timeout or
when the pointer leaves the window — and the cursor follows the same rules
(it hides when the chrome is hidden, cinema mode). Only the engine advances
the image — the stage itself is inert, and the pill's buttons only toggle the
engine (play/pause, order, repeat) or exit slideshow mode.

- `Escape` exits slideshow mode (back to the browsing UI).
- The pill's `×` button also exits slideshow mode.
- While in slideshow mode, the `←` / `→` / `Home` / `End` keys still navigate
  the list, and the pill's play/pause button pauses and resumes the engine.
