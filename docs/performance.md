# Performance pass

Audit-first review of the frontend/backend performance characteristics of
PicTrain, with the fixes that landed. Numbers are from a local machine
(Linux, Wayland), debug build unless noted, and are recorded for the record —
treat them as orders of magnitude, not benchmarks.

## What changed

### Heavy Tauri commands are now async (off the main thread)

Previously the heavy commands were **synchronous**, which Tauri executes on
the main thread (see Tauri docs: *"Commands without the `async` keyword are
executed on the main thread"*). That meant a folder scan or a thumbnail
generation blocked the UI:

- `open_images` / `scan_folder` — now `async`; the folder scan, natural sort
  and asset-scope grant run via `tauri::async_runtime::spawn_blocking`.
- `ensure_thumbnail` — now `async`; image decode + resize + disk write run via
  `spawn_blocking`.
- New `ensure_preview` command — same pattern (see below).

### Large images: downscaled previews in fit mode

Previously the viewer loaded the **full-size** image on every navigation —
a 6000×4000 photo decodes at ~96 MB in the webview, every time you navigate.

Now:

- The backend (`src-tauri/src/preview.rs`) generates a cached JPEG preview of
  a large image (long edge ≤ 2560px), keyed by (path, mtime, size), swept on
  regeneration. Images at or below 2560px are served as-is (the command
  returns `null`).
- The viewer loads the preview in **fit mode** and the full-size image only
  when zoomed in (`zoom > 1`). The src is only reassigned when it actually
  changes, and a stale async resolution is discarded (item-change race).
- The viewer resolves the preview lazily (async) and does not start the full
  image load until the preview settles — a large image never decodes at full
  size just to be immediately discarded.

### Thumbnail strip: rAF-coalesced rendering

The strip rendered on every scroll event. Now scroll events are coalesced
into at most one render per frame (`requestAnimationFrame`, with a
`setTimeout` fallback), so a fast fling through a 1k+ item list does not
churn the DOM on every scroll event. Renders remain synchronous for
`setItems` / `setActive` / resize. Thumbnail URLs are resolved lazily and
cached per index, and no URL is applied after the strip is destroyed.

## Profiling (synthetic folder, 1200 images)

Measured by `src-tauri/src/large_profile.rs` (`cargo test -- --nocapture large`):

| Measurement | Time | Per image |
| --- | --- | --- |
| Scan + natural sort of 1200 images | ~2 ms | 1.7 µs |
| 1200 cold-cache thumbnails (tiny 64×48 PNGs) | ~1.1 s | ~1.0 ms |
| 1200 warm-cache thumbnails | ~7 ms | ~0.01 ms |
| 4000×3000 preview (cold) | ~2.6 s | — (→ 2560×1920 JPEG) |
| Preview cache hit | ~0 ms | — |

Note the tiny-PNG thumbnail numbers are optimistic; a real 4000×3000 photo
decodes at the scale of the preview number (~2–3 s cold, cached afterwards,
off the main thread). The scan is effectively free — no folder-size
pathology.

## App size

| Metric | Before | After |
| --- | --- | --- |
| Frontend bundle (`dist/`, gzipped main JS) | ~104 KB (~15 KB) | ~104 KB (~15 KB) |
| Release binary (`src-tauri/target/release/pictrain`) | 25.7 MB | **21.5 MB** |
| Unused frontend dep `@tauri-apps/plugin-fs` | installed | removed (unused — images render via the asset protocol) |
| Unused backend dep `tauri-plugin-fs` | installed | removed |
| Unused `fs:allow-read-file` capability | granted | removed |
| Unused `icons/android/` + `icons/ios/` (desktop-only app) | 244 KB | removed |

The bundle is tiny (main JS ~50 KB / ~15 KB gzip, CSS ~17 KB). The binary
shrank ~4 MB (~16%) — the fs plugin was the only meaningful win; everything
else is small.

## Audit findings (and what was deliberately left alone)

- **Thumbnails**: already lazy + cached + visible-range rendering — verified;
  no gaps found beyond the rAF throttle and the destroy-guard. The disk cache
  key (path hash + mtime) is correct, including stale-variant sweeping.
- **Image loading**: was full-size on every navigation — fixed (previews).
- **Keyboard/UI responsiveness**: the heavy commands blocked the main thread
  — fixed (async + `spawn_blocking`). Wheel handling is throttled (90 ms for zoom) and image-stepping is
  event-driven (one image per click) — keyboard navigation is pure state
  updates — no gaps found.
- **App size**: fs plugin + mobile icons removed; bundle and binary are
  small.

## Known limitations

- **Cold-cache preview generation for a large photo takes ~2–3 s** (once,
  off the main thread, cached afterwards). The viewer shows a blank stage
  until the preview settles — same pattern as thumbnails.
- **No 1k+ real-photo profiling**: the synthetic folder uses tiny PNGs, so
  thumbnail/preview timings for real 4000×3000 photos are extrapolated from a
  single large-image measurement, not measured across 1200 real photos.
- **Thumbnail strip scroll uses a 3-item margin**; for very long lists the
  strip is O(visible) — fine — but the `renderWindow` loop is still
  synchronous per frame (~10 DOM nodes).
