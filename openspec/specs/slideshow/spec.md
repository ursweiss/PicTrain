# slideshow

## Purpose

The slideshow engine: decides where the slideshow goes (order) and when it
stops (repeat), clamps the interval, and owns the timer lifecycle. Pure
state + timer — no DOM, no Tauri. The same pure rules are mirrored in a
backend module so both sides agree.

## Requirements

### Requirement: Interval clamping

The configured interval SHALL be clamped to a minimum bound (0.5 seconds):
invalid, non-finite, or non-positive values fall back to the minimum. The
interval is the time an image is shown after its transition is done.

#### Scenario: Too-small interval is clamped

- **WHEN** a configured interval below the minimum is set
- **THEN** the engine uses the minimum (0.5 s)

#### Scenario: Invalid interval falls back

- **WHEN** the configured interval is invalid (non-finite or ≤ 0)
- **THEN** the engine uses the minimum

### Requirement: Sequential and random order

In sequential order the engine advances to the next image (wrapping from the
last to the first in endless mode). In random order each cycle is a full
shuffle of all indices — every image appears exactly once per cycle — and a
freshly built cycle SHALL NOT begin with the last-shown image when that can
be avoided (no immediate repeats across cycle boundaries).

#### Scenario: Random cycle covers every image once

- **WHEN** a random-order slideshow plays a full cycle
- **THEN** every index in the list is shown exactly once before the cycle ends

#### Scenario: No immediate repeat across cycles

- **WHEN** a new random cycle is built after the previous one
- **THEN** its first image is not the last-shown image (when more than one image exists)

### Requirement: Repeat behaviour

In `once` mode the slideshow SHALL stop at the end: sequential stops at the
last image, random stops when its shuffled cycle is exhausted (onStop
fires). In `endless` mode it SHALL never stop: sequential wraps around,
random reshuffles a fresh cycle.

#### Scenario: Once + sequential stops at the last image

- **WHEN** a sequential "once" slideshow reaches the last image and its interval elapses
- **THEN** the engine stops (no advance, onStop fires)

#### Scenario: Once + random stops after a full cycle

- **WHEN** a random "once" slideshow exhausts its cycle
- **THEN** the engine stops

#### Scenario: Endless never stops

- **WHEN** an "endless" slideshow reaches the last image
- **THEN** it wraps (sequential) or reshuffles (random) and keeps playing

### Requirement: Timer lifecycle

The engine is a state machine: idle → playing → paused → stopped. play
starts (and from stopped begins a fresh cycle), pause halts the timer,
resume continues, stop ends it, toggle flips playing/paused. The timer
SHALL be rescheduled on every tick and on every settings change. An empty
list SHALL never play.

#### Scenario: Pause halts, resume continues

- **WHEN** the user pauses and resumes a running slideshow
- **THEN** no image advances while paused, and the interval restarts after resume

#### Scenario: Empty list does not play

- **WHEN** play is triggered with zero images
- **THEN** the engine stays idle

### Requirement: Transition excluded from the interval

The transition duration SHALL NOT be counted into the shown time: the next
tick fires interval + transition after the previous tick. The first tick is
exempt (the first image shows for a full interval). A zero or negative
transition is a plain switch (0 ms).

#### Scenario: Transition time added to the interval

- **WHEN** a slideshow with a 1 s transition and a 5 s interval advances
- **THEN** the next tick fires 6 s after the previous one

### Requirement: Live settings changes

Changing interval, transition, order, or repeat while playing SHALL take
effect immediately: the timer is rescheduled with the new interval; changing
the order resets the shuffled cycle. Shrinking the list to zero images pauses
a running slideshow (nothing left to play).

#### Scenario: Interval change reschedules

- **WHEN** the interval is changed while playing
- **THEN** the next tick uses the new interval

#### Scenario: List emptied pauses the slideshow

- **WHEN** the image count drops to zero while playing
- **THEN** the engine pauses
