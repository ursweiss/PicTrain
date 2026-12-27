# platform

## Purpose

Platform integration: Linux single-instance hand-off, window
size/position/fullscreen persistence, slideshow sleep/lock/screensaver
inhibition, the OS region locale for date/time formatting, and Linux
desktop integration for the AppImage. Pure state machines + thin cfg-gated
platform I/O.

## Requirements

### Requirement: Single-instance hand-off (Linux)

The first instance SHALL bind a unix socket in `$XDG_RUNTIME_DIR` and keep
a listener thread. A second launch SHALL forward its startup paths as one
JSON message over that socket before Tauri init and exit; the primary
SHALL open a new window with the handed-off paths. Debug builds use their
own socket, so dev and release builds never hand off into each other.
Malformed messages SHALL be skipped — a bad hand-off never kills the
listener.

#### Scenario: Second launch opens a window in the primary

- **WHEN** PicTrain is launched with a folder while another instance runs
- **THEN** the secondary exits and the primary opens a new window with that folder

#### Scenario: Debug and release never cross

- **WHEN** a debug build launches while a release AppImage runs
- **THEN** no hand-off occurs (separate sockets; independent processes)

### Requirement: Safe degradation of the hand-off

The hand-off SHALL disable itself — degrading to independent processes per
launch — when there is no `$XDG_RUNTIME_DIR`, when the socket is held by a
live primary the process cannot bind, or in E2E test builds (WebDriver port
set). A stale socket file left by a dead primary SHALL be healed on bind; a
live socket SHALL never be stolen.

#### Scenario: Stale socket healed

- **WHEN** a previous instance died leaving its socket file behind
- **THEN** the next launch binds successfully (stale file removed)

#### Scenario: Live primary respected

- **WHEN** a live primary holds the socket
- **THEN** the second launch hands off to it (it never tries to steal the socket)

### Requirement: Window state persistence

The window's size, position and fullscreen state SHALL be saved on close
(physical pixels, JSON in `<data_dir>/pictrain/window.json`) and restored
on launch when the restore setting is enabled. Missing, corrupt or zero-size
state SHALL fall back to the default window; a saved fullscreen state SHALL
restore fullscreen only (the OS manages size/position there); state files
written before the fullscreen field existed SHALL default it to false.

#### Scenario: Restore after restart

- **WHEN** the app restarts with restore enabled and a valid saved state
- **THEN** the window reappears at the saved size/position (or fullscreen)

#### Scenario: Corrupt state falls back

- **WHEN** the window state file is unreadable
- **THEN** the window opens at the configured default

### Requirement: Slideshow power inhibition

While the slideshow plays, the system SHALL be held against idle
sleep/lock/screensaver, and the hold SHALL be released on pause, stop, end,
or list change. Acquire SHALL be idempotent (racing calls collapse into at
most one hold). Each mechanism is best-effort and independent — partial
success is success. All holds release automatically on process exit; the
explicit release is hygiene, not the only defence.

#### Scenario: Slideshow keeps the screen on

- **WHEN** a slideshow plays
- **THEN** idle sleep and lock are inhibited for its duration

#### Scenario: Pause releases

- **WHEN** the slideshow pauses
- **THEN** the inhibition is released

#### Scenario: User sleep still wins

- **WHEN** the user closes the lid or presses the power button
- **THEN** the system sleeps (user-initiated sleep is never prevented — documented platform behavior)

### Requirement: OS region locale for date/time

Date/time formatting SHALL follow the OS region format, not the webview's
default locale. The source is platform-specific: Linux reads POSIX locale
environment variables (LC_TIME first — the desktop region category);
Windows reads the user's "Standards and Formats" locale; macOS has no
independent source (the webview default is already region-correct). Tags
SHALL be normalized (codesets/modifiers dropped); C/POSIX and malformed
values SHALL fall through — never a wrong tag.

#### Scenario: Desktop region wins over LANG

- **WHEN** LC_TIME says de_CH while LANG says en_US
- **THEN** dates format with the Swiss-German region format

#### Scenario: Malformed locale degrades safely

- **WHEN** the locale source yields "C" or garbage
- **THEN** the webview default locale stands (no wrong tag)

### Requirement: Linux desktop integration (AppImage)

For the AppImage artifact, a user-level identifier-based `.desktop` entry
and an icon SHALL be installed under the XDG applications directory,
refreshed on every launch — a rename or update must never leave a stale
`Exec=`. `Exec=` SHALL be quoted and carry `%F` (file arguments, one
process for many); `MimeType=` SHALL cover every supported format incl.
HEIC. Registration SHALL only make PicTrain a candidate — never a default
application; legacy entries are cleaned up on launch.

#### Scenario: Menu + Open with after AppImage launch

- **WHEN** the AppImage is launched (or refreshed) on Linux
- **THEN** the desktop entry matches the current AppImage path and image files list PicTrain as a candidate

#### Scenario: Default application untouched

- **WHEN** desktop integration runs
- **THEN** no default application is set (the default-setting command is never called)
