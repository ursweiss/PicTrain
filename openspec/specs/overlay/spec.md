# overlay

## Purpose

Hover overlay: the activity bar (previous / play-pause / next) and the
idle-driven show/hide behavior for the viewer chrome (topbar, arrows,
thumbnail strip, bottom bar, activity bar).

## Requirements

### Requirement: Activity bar

The overlay SHALL provide an activity bar toolbar inside the viewer with
previous, play/pause (slideshow toggle), and next buttons. The play/pause
button SHALL reflect the slideshow state (icon + pressed state).

#### Scenario: Play/pause reflects slideshow state

- **WHEN** the slideshow is playing
- **THEN** the activity bar's play button shows the pause icon and pressed state

### Requirement: Idle-driven chrome visibility

All viewer chrome SHALL be hidden by default. The chrome SHALL show when
the pointer moves over the viewer and hide after the idle timeout without
movement (default 2 s, configurable; 0 means "never hide") while the
pointer stays within the window. Moving the pointer within the window (e.g.
toward the title bar) SHALL NOT hide the chrome instantly — the idle delay
applies to any pointer within the window.

#### Scenario: Chrome hides after idle

- **WHEN** the pointer is still for longer than the configured idle delay
- **THEN** the chrome hides

#### Scenario: Never-hide setting

- **WHEN** the idle delay is 0
- **THEN** the chrome stays visible after every pointer move

### Requirement: Hold-on-hover

When enabled (default), the hide timer SHALL NOT run while the pointer
hovers any chrome element — the chrome stays visible; leaving an element
restarts a fresh countdown. Hold-on-hover SHALL never apply in slideshow
mode: there the chrome (and the pill) always hides after the set time.

#### Scenario: Hovering keeps the chrome up

- **WHEN** the pointer rests on a chrome element
- **THEN** the chrome stays visible indefinitely (no hide timer runs)

#### Scenario: Slideshow ignores hold-on-hover

- **WHEN** the pointer hovers chrome during a slideshow
- **THEN** the chrome still hides after the set time

### Requirement: Pointer-leave hides instantly (sticky)

When the pointer leaves the window entirely, the chrome SHALL hide
immediately and ignore trailing pointer events until the pointer re-enters
(no flicker). The leave signal comes from the native GTK leave-notify event
on Linux, with a window-blur fallback elsewhere; re-entry shows the chrome
again and restarts the idle countdown.

#### Scenario: Leaving the window hides instantly

- **WHEN** the pointer leaves the window
- **THEN** the chrome hides at once and a trailing pointermove cannot re-show it

#### Scenario: Re-entry restores

- **WHEN** the pointer re-enters the window
- **THEN** the chrome shows and the idle countdown restarts

### Requirement: Pinnable thumbnail strip

The thumbnail strip SHALL be pinnable (always visible) via the toggle-
thumbnails command; the pin state SHALL be queryable and reflected.

#### Scenario: Pin keeps the strip visible

- **WHEN** the strip is pinned and the chrome hides after idle
- **THEN** the thumbnail strip stays visible

### Requirement: Live setting updates

Changing the idle delay or the hold-on-hover rule SHALL take effect
immediately when the chrome is visible (re-arm / re-evaluate); when hidden,
the values are stored for the next pointer move. Invalid idle values fall
back to the default (0 stays "never hide").

#### Scenario: Idle change re-arms

- **WHEN** the idle delay is changed while the chrome is visible
- **THEN** the countdown restarts with the new delay
