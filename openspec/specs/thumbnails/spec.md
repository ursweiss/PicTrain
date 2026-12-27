# thumbnails

## Purpose

The thumbnail strip and its generation pipeline: a lazy, visible-range strip
that stays smooth with 1k+ images, backed by a bounded worker pool, an
in-memory LRU, and an atomic on-disk cache. The frontend strip and the
backend generation/cache share one contract.

## Requirements

### Requirement: Visible-range strip rendering

Only the visible window of thumbnails (plus a small margin) SHALL be
rendered in the DOM, so the strip stays smooth with 1k+ images. Scroll-
driven re-renders SHALL be coalesced to one per frame.

#### Scenario: Large list stays smooth

- **WHEN** a list with more than a thousand images is opened and the strip is scrolled
- **THEN** only the visible window (plus margin) exists in the DOM at any time

### Requirement: Cached thumbnails paint instantly

A thumbnail whose URL is already cached SHALL paint immediately with no
request. The strip's URL cache SHALL be bounded (evicting the oldest quarter
when full) so memory stays flat over long sessions — an eviction only costs
a cheap re-request (a disk/LRU hit, no decode).

#### Scenario: Scroll back onto a cached stretch

- **WHEN** the user scrolls back to a previously generated stretch
- **THEN** its thumbnails paint instantly from the cache (no request, no wait)

### Requirement: Deferred, settle-gated requests

Thumbnail ensure-requests SHALL fire only after the strip settles (a short
debounce, ~400 ms): during a scroll fling or window resize nothing is
requested, so stale positions never do work. When the batch fires,
viewport-visible items are requested first; margin/near items follow.

#### Scenario: Fast fling requests nothing

- **WHEN** the user flings the strip
- **THEN** no thumbnail requests fire until the strip settles

### Requirement: Persistent fill chain

After the visible batch resolves, a persistent fill chain SHALL keep filling
every cold item beyond the rendered window — bounded chunks, nearest to the
current view first — re-firing as each chunk resolves until nothing is
missing. Window changes SHALL NOT abort the chain: stale in-flight jobs are
dropped cheaply at the backend and re-requested fresh in a later pass.
Scrolling into an unrendered stretch lands on cached thumbnails.

#### Scenario: Fill continues while the user navigates

- **WHEN** the visible batch resolves and cold items remain beyond the window
- **THEN** the fill chain keeps running until no cold items remain (or the strip/list is gone)

### Requirement: Session-wide monotonic request epochs

Every thumbnail request SHALL carry a session-wide monotonic epoch; the
backend SHALL drop jobs whose epoch is older than the highest epoch ever
enqueued (superseded by a newer view) at pop time — before any decode, with
an error reply. The epoch counter SHALL NEVER restart for a new strip
instance (a restarted epoch would sit below the backend watermark and every
first request would be dropped as stale); epoch 0 carries no freshness
information and is never dropped.

#### Scenario: Stale job dropped without decoding

- **WHEN** a queued job's epoch is below the watermark when a worker pops it
- **THEN** the job is dropped with an error reply and no decode happens

#### Scenario: New strip continues the epoch

- **WHEN** a new thumbnail strip is created after a previous one
- **THEN** its first requests carry an epoch at or above the previous strip's (never restart at the beginning)

### Requirement: Permanent failure marking

An item that fails to resolve for the current view SHALL be marked
permanently failed for the session — skipped by every batch and fill pass,
so a corrupt or unreadable image is never re-requested forever.

#### Scenario: Corrupt image requested once

- **WHEN** a corrupt image's thumbnail request fails
- **THEN** it is not re-requested again in the session

### Requirement: Active thumbnail centered and highlighted

The active thumbnail SHALL be highlighted (highlight color) and kept
centered in the strip, clamped at the track ends: the first image sits at
the very left, the last at the very right — no whitespace is exposed while
the list overflows, and both ends show the same padding gap. Scroll targets
SHALL be computed against the content width (padding excluded) and the
active thumbnail re-centered on window resize.

#### Scenario: Navigation follows the active image

- **WHEN** the current image changes (navigation, thumbnail click)
- **THEN** the strip centers the active thumbnail (clamped at the ends)

#### Scenario: Resize re-centers

- **WHEN** the window is resized
- **THEN** the active thumbnail is re-centered for the new viewport width

### Requirement: Thumbnail generation rules

Generated thumbnails SHALL target a fixed height (160 px) with the width
scaled to keep the aspect ratio; images smaller than the target height
SHALL be kept as-is (never upscaled). Output SHALL be JPEG.

#### Scenario: Small image not upscaled

- **WHEN** an image smaller than the target height is thumbnailed
- **THEN** it is kept at its original size

### Requirement: Decode by content, not extension

Sources SHALL be decoded by content, not extension: magic-byte detection
wins over the extension (a WebP payload in a `.jpeg` file decodes as WebP),
falling back to the extension when the magic matches nothing — so genuinely
corrupt files still error. HEIC-family sources decode through the heic path
(see the heic spec).

#### Scenario: Mislabeled extension decodes by content

- **WHEN** a file with WebP bytes carries a `.jpeg` extension
- **THEN** its thumbnail generates successfully (content wins)

#### Scenario: Corrupt file still errors

- **WHEN** a file with an image extension contains garbage
- **THEN** thumbnail generation errors (no magic match → extension fallback → decoder rejects)

### Requirement: Disk cache keyed by path and mtime, written atomically

Cached thumbnails SHALL live in the app cache directory keyed by the
source's canonical path hash plus modification time — a replaced or re-saved
image regenerates its thumbnail. Writes SHALL be atomic (temp file in the
same folder, then rename): a crash never leaves a corrupt cache entry, and
a failed write leaves nothing partial behind.

#### Scenario: Replaced image regenerates

- **WHEN** an image file is overwritten and its thumbnail is requested
- **THEN** the new modification time produces a new cache key and the thumbnail regenerates

#### Scenario: Atomic write

- **WHEN** a cache write fails midway
- **THEN** no corrupt or partial cache file exists at the cache path

### Requirement: Bounded worker pool with panic isolation

All thumbnail generation SHALL go through a bounded pool of worker threads
draining one shared FIFO queue — sized to about half the available logical
CPUs, at least one, capped at four (concurrent decode memory stays
bounded). An expert environment override is honored as-is when it parses to
a positive integer; anything else falls back to the auto formula. A job that
panics SHALL be caught and reported as an error — one bad image never kills
the pool.

#### Scenario: Pool capped on big machines

- **WHEN** the app runs on a machine with more than eight logical CPUs
- **THEN** the pool uses at most four workers

#### Scenario: Panicking job isolated

- **WHEN** one thumbnail job panics
- **THEN** the error is reported for that job and the pool continues processing the rest

### Requirement: Result flow with in-memory LRU

A thumbnail request SHALL resolve in this order: in-memory LRU hit → data
URI (no file access at all); disk hit (exact-key existence check) → cache
path; cold → decode + resize → LRU insert → atomic disk write (disk modes)
→ path (disk modes) or data URI (neverCache). The LRU SHALL be bounded
(1024 entries), keyed by (canonical path, mtime), evict oldest-inserted, and
be a single instance shared by all workers (decoding runs outside its lock).

#### Scenario: Memory hit needs no disk

- **WHEN** a thumbnail is in the LRU and its cache file was deleted
- **THEN** the request is served from memory as a data URI

#### Scenario: Disk hit does not regenerate

- **WHEN** an exact cache file exists
- **THEN** its path is returned without decoding

### Requirement: neverCache mode touches no disk

In neverCache mode thumbnails SHALL be served from the in-memory LRU as data
URIs with no disk writes at all — the cache directory is never created for
them.

#### Scenario: No cache dir in neverCache mode

- **WHEN** thumbnails are generated in neverCache mode
- **THEN** nothing is written to the app cache directory

### Requirement: Strip interaction

Clicking a thumbnail SHALL select that image (navigating the viewer). A
mouse click SHALL NOT leave the thumbnail focused (a stale focus outline
would read as a selection next to the real active one); keyboard activation
keeps focus for accessibility. The strip SHALL scroll horizontally on wheel
and expose listbox semantics (role, option labels from file names).

#### Scenario: Click selects

- **WHEN** the user clicks a thumbnail
- **THEN** the viewer navigates to that image

#### Scenario: Wheel scrolls horizontally

- **WHEN** the user scrolls the wheel over the strip
- **THEN** the strip scrolls left/right
