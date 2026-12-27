# viewer

## Purpose

The full-size image viewer: displays the current image from the opened list,
fits it to the window, supports zoom, pan and fullscreen, and provides fast
wrap-around navigation. Navigation never blanks the stage (hold-last-frame),
slow loads show a delayed spinner, and immediate neighbors are prefetched so
stepping through images is instant.

## Requirements

### Requirement: Full-size display with fit

The system SHALL always display the full-size image (there is no preview
pipeline) fitted inside the stage (contain), and SHALL NOT upscale an image
smaller than the stage beyond 100% of its natural size. The rendered zoom
percentage SHALL match the actual on-screen scale, and the displayed image
SHALL respect EXIF orientation.

#### Scenario: Large image fits inside the window

- **WHEN** an image larger than the stage is opened
- **THEN** it renders at the largest scale that fits entirely inside the stage, centered

#### Scenario: Small image is not upscaled

- **WHEN** an image smaller than the stage in both dimensions is opened
- **THEN** it renders at 100% of its natural size, centered

#### Scenario: Zoom readout matches the screen

- **WHEN** an image is rendered
- **THEN** the zoom percentage in the footer equals the rendered scale relative to the natural size (fit scale × zoom multiplier), rounded to whole percent

### Requirement: Stepped zoom with pointer anchor

The system SHALL support stepped zoom in/out (fixed ×1.25 step) around the
fit level. When the pointer is inside the window, zoom SHALL anchor at the
pointer; otherwise at the stage center (or always at center when configured).

#### Scenario: Zoom in and out

- **WHEN** the user zooms in (or out)
- **THEN** the rendered scale changes by one fixed step, clamped to the zoom bounds

#### Scenario: Zoom anchors on the pointer

- **WHEN** the pointer is inside the window and the user zooms
- **THEN** the image content under the pointer stays under the pointer (the edge clamp wins over the anchor when they conflict)

### Requirement: Zoom bounds

Zoom SHALL be bounded below by a minimum (10% of fit) and above by the lower
of a hard maximum (1600% of natural size) and a rendered-layer cap that
accounts for the device pixel ratio — the rasterized image never crosses the
platform's mis-paint boundary.

#### Scenario: Layer cap below the hard maximum

- **WHEN** an image is large enough that the device-pixel layer cap falls below 1600%
- **THEN** zooming stops at the lower cap and the image never renders squashed

### Requirement: Fit/original level toggle

The system SHALL provide a fit ↔ original toggle: at fit it goes to original
(100%), at original it returns to fit, at any other level it returns to fit.

#### Scenario: Toggle fit / original

- **WHEN** the image is at fit and the user triggers the level toggle
- **THEN** it renders at 100% of natural size; triggering it again returns to fit; triggering it from any other level returns to fit

### Requirement: Clamped pan

When the rendered image is larger than the stage, the user SHALL be able to
pan it by dragging or by keyboard (small and large step sizes from settings).
Pan SHALL always be clamped so that no image edge can appear inside the stage
while the image is larger than it; an axis in which the image fits is forced
to centered.

#### Scenario: Drag pan respects edges

- **WHEN** the user drags a zoomed-in image
- **THEN** the image follows the pointer but stops so the stage never shows background beyond an image edge

#### Scenario: Fitting axis cannot pan

- **WHEN** the image fits the stage in one axis but overflows in the other
- **THEN** the fitting axis stays centered and only the overflowing axis can pan

### Requirement: Slideshow mode always shows fitted images

In slideshow mode, zoom and pan SHALL be inert: images are always shown
fitted and centered. Entering slideshow mode SHALL reset any zoom/pan to fit.

#### Scenario: Zoom attempt during slideshow

- **WHEN** the user triggers zoom or pan while a slideshow is running
- **THEN** the image remains fitted and centered

#### Scenario: Entering slideshow resets the view

- **WHEN** a zoomed or panned image enters slideshow mode
- **THEN** it snaps back to fit, centered

### Requirement: Navigation never blanks the stage

When navigating between images, the outgoing image SHALL remain on screen
until the incoming image is fully loaded AND paint-ready (the reveal is
decode-gated). A failed load (broken image or failed source resolution)
SHALL leave whatever is on screen untouched, SHALL surface an error, and
SHALL NOT break further navigation. A pathological decode that never
resolves SHALL still reveal after a generous fallback (3 s) so the stage can
never wedge with a stuck spinner and a permanently held image.

#### Scenario: Fast navigation shows the previous photo

- **WHEN** the user navigates faster than images load
- **THEN** the stage always shows either the previous or the incoming image — never an empty stage

#### Scenario: Broken image keeps the current view

- **WHEN** an image fails to load
- **THEN** the previously displayed image stays, an error is reported, and navigation continues to work

### Requirement: Neighbor prefetch

After each settled image, the system SHALL prefetch the immediate neighbors
(next and previous) so navigating to a prefetched image shows it instantly.
Prefetch SHALL run only when the viewer has settled — a fast fling SHALL NOT
trigger per-skipped-image work — and SHALL look ahead while a navigation
direction is held. For HEIC sources the prefetch SHALL warm the backend
transcode cache.

#### Scenario: Instant navigation to a prefetched neighbor

- **WHEN** the user navigates to an image that was prefetched and fully loaded
- **THEN** it appears immediately (element promotion), with no fetch wait

#### Scenario: No prefetch storm during a fling

- **WHEN** the user navigates rapidly through many images
- **THEN** prefetch work happens only at settled images, never for every skipped image

#### Scenario: Promoted image pays no decode

- **WHEN** a prefetched element is promoted on navigation
- **THEN** its bitmap was decode-warmed in the background, so the reveal is instant

### Requirement: Delayed loading spinner

A single loading spinner SHALL appear only when an image load takes longer
than a short threshold (400 ms) — blink-fast swaps SHALL NOT show it. Every
terminal state (swap settled, load failed, image unloaded, swap superseded,
viewer destroyed) SHALL clear the spinner and its timer, so it can never get
stuck visible.

#### Scenario: Fast swap shows no spinner

- **WHEN** an image loads within the threshold
- **THEN** no spinner is ever shown

#### Scenario: Slow load shows the spinner, settling clears it

- **WHEN** an image takes longer than the threshold
- **THEN** the spinner appears, and disappears as soon as the swap completes or fails

### Requirement: Fullscreen toggle

The system SHALL toggle window fullscreen via button and shortcut; the
control's icon, label and pressed state SHALL reflect the current fullscreen
state.

#### Scenario: Toggle fullscreen

- **WHEN** the user triggers the fullscreen toggle
- **THEN** the window enters or exits fullscreen and the button state updates accordingly

### Requirement: Counter and file name

The viewer SHALL show the position within the opened list ("n / total") and
the current file's name.

#### Scenario: Counter updates on navigation

- **WHEN** the user navigates to another image
- **THEN** the counter and name reflect the new current image

### Requirement: Re-render stability

Re-setting the same image (slideshow pause/resume, a settings change, an
unrelated re-render) SHALL keep the loaded image and its zoom/pan — only the
counter/name metadata may change.

#### Scenario: Settings change during zoom

- **WHEN** a settings change re-renders the viewer for the current image
- **THEN** the image stays loaded at the same zoom and pan

### Requirement: Slideshow transitions

Slideshow image swaps SHALL support three transitions — simple (immediate),
fade, slide — with unknown values falling back to simple. Transitions
animate only in slideshow mode; browsing navigation swaps without animation
(still hold-last-frame). The transition duration SHALL be excluded from the
slideshow interval: the engine schedules the next slide interval + duration
after the previous tick.

#### Scenario: Fade in slideshow

- **WHEN** the slideshow advances with transition "fade"
- **THEN** the incoming image fades in while the outgoing one fades out over the configured duration

#### Scenario: Browsing never animates

- **WHEN** the user navigates manually outside slideshow mode
- **THEN** the swap happens without transition animation
