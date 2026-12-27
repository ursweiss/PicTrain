# landing

## Purpose

The landing screen: the full-window empty state shown when no images are
loaded — open actions, drag & drop hint, and the top-right chrome controls.

## Requirements

### Requirement: Landing screen shown when no images are loaded

The landing screen SHALL render as the full-window empty state whenever no
images are loaded: brand hero art (fixed app-icon design; light and dark
variants, exactly one shown per theme), an "Open files" and an "Open folder"
button side by side, an "OR" divider, and a drag & drop hint. When images
are opened, the landing is replaced by the viewer.

#### Scenario: Empty state on start

- **WHEN** the app starts without opening anything
- **THEN** the landing screen is shown with both open buttons and the drop hint

#### Scenario: Opening images replaces the landing

- **WHEN** images are opened (dialog, drop, CLI args)
- **THEN** the viewer takes over the window (the landing is gone)

### Requirement: Open actions wired to the open flow

"Open files" SHALL open a multi-select file dialog filtered to supported
image extensions; "Open folder" SHALL open a folder dialog. Both feed the
app's open flow, which replaces or appends to the list per the
folder-handling setting.

#### Scenario: Open files filters to images

- **WHEN** the user clicks "Open files"
- **THEN** the file dialog shows only supported image extensions

#### Scenario: Open folder feeds the open flow

- **WHEN** the user picks a folder
- **THEN** the folder's images open per the replace/append setting

### Requirement: Top-right chrome controls

The top-right corner SHALL hold a fullscreen toggle, a theme quick-cycle
button, and the settings button — mirroring the viewer's chrome. Their
state SHALL be reflected: the fullscreen button shows the current state
(icon/label/pressed), the theme button shows the current theme with the
next one in the tooltip, and the settings button can carry an
update-available badge (a CSS state class — the SVG icon itself is never
modified).

#### Scenario: Fullscreen state reflected

- **WHEN** the window enters fullscreen while the landing is shown
- **THEN** the landing's fullscreen button shows the exit-fullscreen state

#### Scenario: Update badge on settings

- **WHEN** an update becomes available
- **THEN** the settings button carries the update badge (the icon stays unchanged)

### Requirement: Platform-aware modifier naming

Button tooltips SHALL name the primary modifier for the platform: Cmd on
macOS, Ctrl elsewhere.

#### Scenario: macOS tooltips name Cmd

- **WHEN** the landing renders on macOS
- **THEN** the settings/fullscreen tooltips name the Cmd modifier
