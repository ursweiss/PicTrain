# shortcuts

## Purpose

The keyboard shortcut engine: the command set with default bindings, binding
syntax and normalization, layout-aware and platform-aware key matching, user
customization (merge/reset), recording, and conflict detection. Pure logic —
no DOM, no Tauri.

## Requirements

### Requirement: Command set with platform-aware defaults

The system SHALL provide a fixed set of keyboard commands: navigation
(prev/next/first/last), zoom (in/out/fit/original/toggle-level), pan (four
directions, small and large steps), toggleFullscreen, toggleSlideshow,
toggleThumbnails, openImport, openImportFolder, settings, unloadImages, quit.
Each command SHALL have one or more default bindings; defaults SHALL be
platform-aware: on macOS the primary modifier is Cmd (meta), elsewhere Ctrl.

#### Scenario: macOS defaults use Cmd

- **WHEN** default bindings are resolved on macOS
- **THEN** primary-modifier defaults use the meta (Cmd) modifier (e.g. Cmd+O), elsewhere Ctrl+O

### Requirement: Binding syntax and normalization

Bindings SHALL be written as a modifier chain plus a final key
("ctrl+shift+f", "F11", "space", "+", "ctrl++" for the plus key). Bindings
SHALL be normalized to a canonical lowercase form (canonical modifier order)
so conflict detection is exact. Invalid bindings SHALL be rejected: unknown
modifiers, a trailing "+" with no key, modifier-only keys, and unknown
multi-character key names.

#### Scenario: Canonical normalization

- **WHEN** "Shift+CTRL+F" is normalized
- **THEN** it becomes "ctrl+shift+f"

#### Scenario: Invalid binding rejected

- **WHEN** a binding has an unknown modifier ("hyper+f") or no key ("ctrl+")
- **THEN** it is rejected rather than stored

### Requirement: Physical-key identity for digits, named keys and numpad

Digits, named keys (arrows, F-keys, space, …) and numpad keys SHALL match by
physical key code: a top-row digit binding never fires on a numpad press, and
a numpad binding never fires on the top row. Single-character symbols SHALL
match by produced character on a non-numpad key — the symbol's shift state is
implicit (e.g. "+" is Shift+=).

#### Scenario: Numpad never fires a top-row binding

- **WHEN** a command is bound to "0" and the user presses Numpad0
- **THEN** no command fires (the binding matches only the top-row Digit0)

#### Scenario: Symbol binding matches the shifted keypress

- **WHEN** "+" is bound and the user presses Shift+= (producing "+")
- **THEN** the binding fires (the symbol carries its shift implicitly)

### Requirement: Letters match by produced character

Letter bindings SHALL match by the produced character on any keyboard layout
and script: a letter binding fires on the key labeled with that letter in the
user's layout (QWERTZ Z/Y, AZERTY Q/A, Cyrillic, CJK) — not on a fixed
physical position.

#### Scenario: QWERTZ letter fires on its keycap

- **WHEN** a command is bound to "z" and the user presses the QWERTZ key labeled "Z" (physical code KeyY, produced "z")
- **THEN** the command fires

#### Scenario: Cyrillic letter binding

- **WHEN** a command is bound to the produced character "ф" and the user presses the key producing "ф" (physical KeyA on a Russian layout)
- **THEN** the command fires

### Requirement: Latin defaults on non-Latin keyboards

A Latin-letter binding SHALL additionally fire on the US key position when
the layout places a NON-Latin letter there (so Latin defaults stay usable on
Russian/Greek/Japanese keyboards), but SHALL NOT double-fire when the layout
places a different LATIN letter there — swapped keys stay exclusive.

#### Scenario: Latin default on a non-Latin keyboard

- **WHEN** a command uses the Latin default "f" and the user's Russian layout places the Cyrillic "а" on the physical KeyF position
- **THEN** the binding still fires via the US-position fallback

#### Scenario: Swapped Latin keys stay exclusive

- **WHEN** a command is bound to "y" on a QWERTZ layout (where the physical KeyY position produces "z")
- **THEN** the command does NOT fire on that key (produced-character identity is exclusive for Latin letters)

### Requirement: Platform modifier semantics

Modifier matching SHALL be platform-aware: on macOS, "ctrl" matches the Ctrl
key only and "meta" the Cmd key only — they are distinct bindings. Elsewhere,
a "ctrl" binding matches Ctrl and the meta key (Super/Win) — the legacy fold —
while a "meta" binding requires the meta key exactly. Symbol bindings are
exempt from the strict shift rule (shift is implicit in the symbol).

#### Scenario: macOS distinguishes Ctrl and Cmd

- **WHEN** a "meta+o" binding is active on macOS and the user presses Ctrl+O
- **THEN** no command fires (Cmd and Ctrl are different keys there)

#### Scenario: Legacy fold elsewhere

- **WHEN** a "ctrl+o" binding is active on Linux or Windows and the user presses Super+O (meta)
- **THEN** the command fires (off macOS, "ctrl" matches Ctrl and the meta key)

### Requirement: User customization

The effective bindings SHALL be a user map merged over the defaults: unknown
command ids ignored; invalid bindings dropped; bindings normalized and
deduplicated per command; a command missing from the map keeps its
platform-aware defaults; an explicit empty binding list leaves the command
unbound. Per-command and full reset to defaults SHALL be supported.

#### Scenario: Explicit empty list unbinds

- **WHEN** a command's binding list is explicitly empty in the user map
- **THEN** that command never fires from the keyboard

#### Scenario: Reset restores defaults

- **WHEN** the user resets all shortcuts
- **THEN** every command has its platform-aware default bindings again

### Requirement: Recording bindings from key presses

When the user records a new binding by pressing keys, the system SHALL derive
the binding with the same identity rules as matching: symbols recorded
without an explicit shift (implicit), letters recorded by produced character
in any script, and on macOS Ctrl and Cmd recorded as distinct modifiers
(elsewhere both record as the primary modifier).

#### Scenario: macOS records Cmd+Ctrl distinctly

- **WHEN** on macOS the user records Cmd+Ctrl+A
- **THEN** the binding is "meta+ctrl+a" (both modifiers kept)

### Requirement: Dispatch and conflict detection

Key events SHALL dispatch to the first command (in canonical command order)
whose bindings match; an unbound command never fires. Bindings shared by more
than one command SHALL be detectable as conflicts (reported sorted by
binding), and the commands using a given binding SHALL be queryable.

#### Scenario: First match wins

- **WHEN** after customization two commands could match the same event
- **THEN** the earlier command in canonical order executes

#### Scenario: Shared binding is a conflict

- **WHEN** two commands end up with the same normalized binding
- **THEN** the overlap is reported as a conflict listing both commands
