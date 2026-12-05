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
| Previous image | `←` (ArrowLeft) |
| Next image | `→` (ArrowRight) |
| First image | `Home` |
| Last image | `End` |
| Zoom in | `Ctrl/Cmd+=` |
| Zoom out | `Ctrl/Cmd+-` |
| Zoom fit | `0` |
| Toggle fullscreen | `Ctrl/Cmd+Shift+F` |
| Toggle slideshow | `Space` |
| Toggle thumbnails | `T` |
| Open / import | `Ctrl/Cmd+O` |
| Settings | `Ctrl/Cmd+,` |
| Quit | `Ctrl/Cmd+Q` |

Defaults can be changed per command (or globally) in Settings → Shortcuts,
where each command lists its bindings, a **Record** button captures the next
keypress, and bindings shared by two commands are flagged as conflicts.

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

## Slideshow mode

`Space` toggles the slideshow: entering slideshow mode hides the browsing
chrome (thumbnail strip, arrows, bottom bar and activity bar) and shows a
floating pill with play/pause, order and repeat toggles. Only the engine
advances the image — clicking the pill or the stage does nothing.

- `Escape` exits slideshow mode (back to the browsing UI).
- The pill's `×` button also exits slideshow mode.
- While in slideshow mode, the `←` / `→` / `Home` / `End` keys still navigate
  the list, and the pill's play/pause button pauses and resumes the engine.
