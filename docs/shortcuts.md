# Keyboard Shortcuts

PicTrain is fully keyboard-driven. Every command can be bound to one or more
keys (multiple bindings per command), and every binding is customizable in
**Settings → Shortcuts**.

## Binding format

Bindings are stored as lowercase strings, modifiers in canonical order:

```
<modifier>+<modifier>+<key>
```

- Modifiers: `ctrl` (the Ctrl key), `meta` (Cmd on macOS, Super/Win on
  Windows/Linux — written as `cmd` / `command` / `meta` / `super`), `shift`,
  `alt`. On macOS `ctrl` and `meta` are distinct keys; elsewhere `ctrl` keeps
  the legacy folded meaning (it matches Ctrl and the Super/Win key) — see
  *Modifier keys per OS* below.
- Key: a single character (`f`, `0`, `,`, `+`, …) or a named key
  (`space`, `escape`, `arrowleft`, `home`, `end`, `pageup`, `f1`–`f12`, …) —
  for keys on the normal keyboard. NumPad keys carry a `numpad`-prefixed
  token (e.g. `numpad1`, `numpadadd`, `numpadenter`) so they are distinguishable
  from the normal-keyboard keys that produce the same character.

Examples: `ctrl+shift+f`, `f11`, `space`, `ctrl+,`, `ctrl+-`, `numpad1`.

Matching is **physical** (`event.code`) for digits, named keys and NumPad
tokens: a binding for the top-row key fires on that physical key only —
pressing the NumPad twin of the same character (e.g. `1`) does not fire it,
and vice versa. **Letters are the exception**: they are recorded from,
and match the **produced character** (`event.key`) on a non-NumPad key, so a
letter binding fires on the key that produces that letter on your keyboard
layout — on **any** layout and in **any** script. The physical `event.code`
names the US key position — on a swapped layout (QWERTZ: `Y`/`Z`; AZERTY:
`Q`/`A`) the code letter is not the keycap you pressed, which is why a
Swiss-German `Z` key used to record as `Y`; the same goes for non-Latin
alphabets (a Russian `Ф` key used to record as the Latin letter of its
position). Latin-letter bindings — every default is Latin — additionally
match the US key position when your layout places a **non-Latin** letter
there, so the defaults stay usable on Russian/Greek/Japanese keyboards.
Single-character symbols (e.g. `+`) match any event producing that character
on a non-NumPad physical key, and keep their `shift` implicit (a shifted
keypress produces the symbol). Letter/digit bindings keep a strict shift rule;
all other named keys and NumPad tokens match by code. If `event.code` is
unavailable (missing or unsupported), matching falls back to the produced
character — that fallback cannot distinguish NumPad from top-row keys.

Display: normal-keyboard keys are shown as the character only (`1`, `+`);
NumPad keys are shown with a `Num` prefix (`Num 1`, `Num +`). Letters and
symbols display the character your layout produces, in any script (a
Swiss-German `Z` key records and shows `Z`, a Russian `Ф` key shows `Ф`).
Digits and NumPad labels are US-layout — other layouts may produce a
different character for the same physical key.

## Modifier keys per OS

PicTrain asks the backend which OS it runs on (the `get_platform` command)
and adapts the modifier keys accordingly:

- **macOS** — `Cmd` (`meta`) and `Ctrl` (`ctrl`) are **distinct keys**: both
  can be bound and recorded separately (recording `Cmd+Ctrl+A` stores both),
  and the default bindings use **Cmd** (`Cmd+O`, `Cmd+Q`, `Cmd+Arrow`, …).
- **Linux / Windows** — `Ctrl` is the primary modifier and the defaults use
  it. The Super/Win key keeps the legacy fold into `ctrl`: a `ctrl+…` binding
  also fires on Super/Win+key. `meta` bindings are not recordable there — and
  on Linux the webview does not deliver the Super modifier with the key at
  all (see Caveats).

## Default bindings

All defaults use **normal-keyboard keys** (not NumPad). Bindings recorded via
Settings → Shortcuts keep that convention; the engine enforces it — digits and
named keys match on physical codes, letters and symbols only on non-NumPad
keys — a default can never fire on a NumPad press.

| Command | Default binding |
| --- | --- |
| Previous image | `←` (ArrowLeft), `↑` (ArrowUp) |
| Next image | `→` (ArrowRight), `↓` (ArrowDown) |
| First image | `Home` |
| Last image | `End` |
| Zoom in | `+`, `Ctrl+=` |
| Zoom out | `-`, `Ctrl+-` |
| Zoom fit | `0` |
| Zoom to 100% | `9` |
| Toggle fit/original zoom | `.` |
| Pan left (small step) | `Ctrl+←` |
| Pan right (small step) | `Ctrl+→` |
| Pan up (small step) | `Ctrl+↑` |
| Pan down (small step) | `Ctrl+↓` |
| Pan left (large step) | `Shift+←` |
| Pan right (large step) | `Shift+→` |
| Pan up (large step) | `Shift+↑` |
| Pan down (large step) | `Shift+↓` |
| Toggle fullscreen | `F`, `Ctrl+F` |
| Toggle slideshow | `S`, `Ctrl+S`, `Space` |
| Toggle thumbnails | `T`, `Ctrl+T` |
| Open / import files | `Ctrl+O` |
| Open / import folder | `Ctrl+Shift+O` |
| Settings | `Ctrl+,` |
| Unload images | `Ctrl+Backspace` |
| Quit | `Ctrl+Q` |

The table shows the Linux/Windows defaults. **On macOS the defaults use `Cmd`
instead of `Ctrl`** — the same table with every `Ctrl` replaced by
`Cmd` (`Cmd+O`, `Cmd+Q`, `Cmd+Arrow`, …).

The toggle fit/original zoom shortcut switches between the two anchor zoom
levels: at **fit** it goes to **original** (100%) and back; anywhere else
(zoomed in or out) it switches to **fit** first. Both anchor levels are
detectable by the rendered scale, so a manually stepped zoom that lands at
100% also toggles back to fit.

Defaults can be changed per command (or globally) in Settings → Shortcuts,
where each command lists its bindings, a **Record** button captures the next
keypress, and bindings shared by two commands are flagged as conflicts. Only
one command can be recorded at a time — pressing **Record** on another entry,
or **Cancel**, ends the active capture.

### Upgrading from older versions (macOS)

Bindings saved by earlier versions used the folded `ctrl` token — it meant
"the primary modifier", i.e. Cmd on macOS. After the modifier rework `ctrl` means the
literal Ctrl key on every OS, so those saved bindings now require physical
Ctrl+key; they are **not** rewritten automatically. If your macOS shortcuts
stopped working after the upgrade, use Settings → Shortcuts → **Reset all to
defaults** — the macOS defaults are Cmd-based — or rebind the affected
commands.

### Upgrading from older versions (non-US keyboard layouts)

Before the layout rework, letter bindings were keyed by their US-layout physical position,
so the recorded letter was the US code letter rather than the keycap:

- **Swapped layouts** (QWERTZ `Y`/`Z`, AZERTY `Q`/`A`): pressing the key
  labeled `Z` on a Swiss-German keyboard stored `ctrl+y` (the code position
  of the `Z` keycap) and fired on that physical key. Since the rework, letters fire
  on the key that *produces* the token's letter, an old `ctrl+y` binding now
  fires on the key labeled `Y` instead of `Z` (same for `ctrl+z`, and for
  AZERTY `Q`/`A`). Re-record the affected bindings in Settings → Shortcuts.
- **Non-Latin layouts** (Russian, Greek, CJK, …): a recorded shortcut stored
  the Latin letter of the key position (e.g. Ctrl+`Ф` stored `ctrl+a`). Since the rework
  the binding stores the produced character (`ctrl+ф`), so the old
  Latin token now matches a key producing that Latin letter — which a pure
  non-Latin layout has none of — and is inert. Re-record the affected
  bindings.

The defaults need no action. On QWERTZ they are unaffected (no default uses
`Y`/`Z`). On AZERTY the Quit default `Ctrl+Q` used to fire on the key labeled
`A` (physical KeyQ); it now fires on the key labeled `Q` — as labeled. On
non-Latin layouts the Latin defaults keep firing on the same physical keys
(code-position fallback, see *Binding format*).

## Pan shortcuts (Ctrl/Shift+Arrow — Cmd/Shift+Arrow on macOS)

The pan commands move the **visible region** toward that direction (the image
content shifts opposite — like standard scrolling): Ctrl+← shows more of the
image's left part, Ctrl+→ shows more of its right part (and same for ↑/↓).
Small steps are Ctrl+Arrow (`Cmd+Arrow` on macOS); large steps are Shift+Arrow, with the step sizes
configurable in Settings → Viewer (small and large separately). Pan is clamped
so no image edge can appear inside the window when it overflows; in slideshow mode (always fitted) they are inert. Each arrow
direction is a separate command, so every binding is configurable independently.

## Caveats

- **OS-reserved keys cannot be captured reliably.** Global OS shortcuts are
  handled by the operating system before the app sees them (e.g. `F11`
  fullscreen on some desktops, `Ctrl+Alt+Delete`, `Super`/Windows key
  combos, `Alt+Tab`). Do not rely on binding those — they may never reach
  the app. Prefer plain keys and modifier combos that the OS does not reserve.
- **Super/Meta is not a usable modifier on Linux.** The desktop reserves the
  Super key, and on Wayland the webview does not deliver the modifier state
  with the key at all — recording "Super+Z" yields a bare "Z" binding (the
  modifier is silently lost, indistinguishable from pressing Z). Do not bind
  Super combos on Linux. On Windows the Super key keeps the legacy fold into
  `ctrl` (a `ctrl+…` binding also fires on Super+key).
- The binding for a key that is held by the OS (e.g. `Ctrl+Alt+Delete`) will
  never fire — capture-mode shows the keys you press, but the OS may
  intercept them first.
- Focused buttons keep their native behavior: pressing `Space` on a focused
  button activates it instead of toggling the slideshow.
- **NumPad bindings are inert on keyboards without a NumPad** (e.g. laptop
  keyboards) — the key physically cannot be pressed, so such bindings never fire.
- **Letters and symbols are layout-aware; digits and named keys are physical**:
  a letter binding fires on the key that produces that character on your
  layout, in any script (since the rework — a Swiss-German keyboard records `Z` as `Z`,
  a Russian one records `Ф` as `Ф`), and symbols keep their produced character
  as their token. The Latin defaults stay usable on non-Latin layouts through
  the code-position fallback (see *Binding format*). Digit bindings keep the
  physical top-row identity (NumPad exclusion) and named keys match by
  physical code, so those remain US-centric where layouts differ. See *Upgrading
  from older versions* for pre-rework letter bindings.
- The shortcuts engine replaces the fixed Phase 1 defaults; the keydown
  handler is `src/main.js` and the engine is `src/shortcuts.js`.

## Unloading the images

`Ctrl+Backspace` (`Cmd+Backspace` on macOS) unloads all images and falls back to the landing page —
the home button in the viewer's top-right corner does the same. The command
is inert on the landing page (nothing to unload) and inert in slideshow mode
(the browsing chrome, and the home button, are hidden there — use `Escape`
first to exit slideshow mode, then `Ctrl+Backspace`). The thumbnail disk
cache is kept — it is shared and intentional.

## Slideshow mode

`S`, `Ctrl+S` (`Cmd+S` on macOS) or `Space` toggles the slideshow: entering slideshow mode hides the browsing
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
