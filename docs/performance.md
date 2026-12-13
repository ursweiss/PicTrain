# Performance pass

Audit-first review of the frontend/backend performance characteristics of
PicTrain, with the fixes that landed. Numbers are from a local machine
(Linux, Wayland), debug build unless noted — treat them as orders of
magnitude, not benchmarks. **Debug builds are ~10–12× slower than release**
(a real 4000×3000 photo decodes in ~60–75 ms release vs ~5 s debug), so
judge the pipeline against a **release build**.

## What changed (thumbnails: bounded worker pool + in-memory LRU, 2026-12)

Previously every cold ensure_thumbnail was a separate `spawn_blocking` job —
a fast scroll fired ~10–17 concurrent decode jobs at once (RSS +1.7 GiB on a
36-job burst), and the per-ensure directory sweep added an O(N) scan.
Thumbnails are now produced by a **bounded worker pool** (auto-sized, capped):

- `ensure_thumbnail` (async command) queues a job with an epoch and awaits
  the oneshot reply — no per-call thread pool, never an OS thread.
- The pool is sized to **~half the available logical CPUs** — `clamp(logical/2,
  1, MAX_WORKERS)` with `MAX_WORKERS = 4`: a small machine gets one worker, an
  8-core/16-thread machine four. Concurrent decode memory (~70–100 MB per
  in-flight large photo, ≤ ~400 MB with four workers) and bursts of reads on
  network drives stay bounded, and no more than half the physical cores are
  ever busy on thumbnails. The `PICTRAIN_THUMB_WORKERS` environment variable
  overrides the pool size as-is (benchmarks and debugging). Each worker thread
  processes one job at a time — decodes are independent, CPU-bound units of work
  (the `image` crate's thumbnail path is single-threaded per image), so the pool
  scales near-linearly up to its cap. One LRU instance is shared by every worker
  thread behind a short-held mutex (the decode runs outside the lock); commands
  never touch it directly.
- `ensure()` bumps a process-wide epoch watermark before the job lands; a worker
  drops any job whose epoch is older than that watermark at pop time — superseded
  (scrolled-away) views never start decoding. In-flight stale decodes cannot be
  cancelled; that waste is bounded by the pool size and one image each.
- Cache reads are **memory-first**: a bounded LRU (~1024 entries, JPEG
  bytes keyed by path + mtime) serves repeat reads with no file access.
  Disk hits return the cached path; cold misses generate → LRU insert →
  atomic disk write (temp + rename). `neverCache` mode keeps the LRU only —
  no disk writes, data-URI results.
- The strip fires requests only after scroll/resize settles (~400 ms, visible
  items first) — no per-frame requests. Once the visible batch resolves, a
  persistent fill chain keeps going: bounded chunks of `FILL_CHUNK` items (nearest
  to the current view first), re-fired as each chunk resolves until nothing cold
  remains — the worker pool keeps working, so scrolling into an unrendered stretch
  lands on cached thumbs. The chain is NOT aborted by window changes: stale in-flight
  fill jobs are dropped cheaply at the backend (error replies, no decode — items they
  were for remain cold and are re-requested fresh in a later pass), so navigation
  mid-fill simply changes which items come next. Requests carry an epoch; failed items
  are requested once and then skipped for the session. `urlCache` is bounded (1024
  entries). Cached thumbs paint instantly on rebuild, never waiting for the debounce.
  In `neverCache` mode the same continuous fill applies — memory stays bounded by the
  two caches (frontend `urlCache` and the worker's LRU, both capped at 1024 entries).
- The disk cache (age/size policy) and startup/exit sweeps are unchanged —
  only the per-ensure `sweep_stale()` directory scan was removed (the policy
  sweeps are the right eviction mechanism). The atomic write also means a
  crash can no longer leave a corrupt file accepted as valid by the exact-key
  `exists()` check.

### Previews removed entirely

The backend preview pipeline (`preview.rs`, `ensure_preview`) is gone: fit
mode renders the original image directly (Gwenview's model). The full-size
image is loaded on every navigation — a deliberate trade accepted for one
render path and no second pipeline. The stale `previews/` folder is removed
once at startup (best effort); the cache policy now sweeps only thumbnails.
The in-memory LRU replaces the old "decode once per navigation" behavior for
thumbs — and there is no longer a preview to decode.

## Profiling (synthetic folder, 1200 images)

Measured by `src-tauri/src/large_profile.rs` (`cargo test -- --nocapture large`):

| Measurement | Time | Per image |
| --- | --- | --- |
| Scan + natural sort of 1200 images | ~2 ms | 1.7 µs |
| 1200 cold-cache thumbnails (tiny 64×48 PNGs) | ~1.1 s | ~1.0 ms |
| 1200 warm-cache thumbnails | ~7 ms | ~0.01 ms |

The tiny-PNG thumbnail numbers are optimistic; a real photo decodes at the
scale of its pixel count (~57–85 ms cold release for a 6000×4000, ~5 s debug).
The scan is effectively free — no folder-size pathology.

## App size

| Metric | Before (earlier pass) | After |
| --- | --- | --- |
| Frontend bundle (`dist/`, gzipped main JS) | ~104 KB (~15 KB) | ~104 KB (~15 KB) |
| Release binary | 25.7 MB | **21.5 MB** (earlier pass; previews deletion makes it smaller still) |
| Unused frontend dep `@tauri-apps/plugin-fs` | installed | removed (unused — images render via the asset protocol) |
| Unused backend dep `tauri-plugin-fs` | installed | removed |
| Unused `icons/android/` + `icons/ios/` (desktop-only app) | 244 KB | removed |

## Audit findings (and what was deliberately left alone)

- **Thumbnails**: now lazy + cached + visible-range rendered through a serial
  worker with memory-first reads — verified; no gaps found beyond the rAF
  coalescing and destroy-guards. The disk cache key (path hash + mtime) is
  correct; stale variants are evicted by the startup/exit policy sweeps.
- **Image loading**: renders the full image on every navigation (previews
  removed) — accepted trade, ~60 ms release / ~300+ ms debug per navigation.
- **Keyboard/UI responsiveness**: heavy commands no longer block the main
  thread — folder scans via `spawn_blocking`, thumbnails via the worker;
  wheel handling is throttled and image-stepping is event-driven.
- **App size**: fs plugin + mobile icons removed earlier; bundle and binary
  are small.

## Known limitations

- **Debug builds are slow**: ~5 s per cold thumb (full decode, pool of up to 4).
  A release build is the right way to judge real performance; scaled-decode
  via `zune-jpeg` is a possible follow-up (not adopted — it pulls an RC
  dependency). Large real photos therefore still feel slow in debug builds —
  expected, not a regression.
- **No 1k+ real-photo profiling**: the synthetic folder uses tiny PNGs, so
  cold-thumb numbers for real photos are measured on individual files (see
  debug/report.md), not across a synthetic-real mix.
- **Thumbnail strip renders DOM synchronously** per frame (~17 buttons) with a
  3-item margin — fine for long lists, but the window rebuild still happens on
  every scroll frame (cheap; no work fires until settle).
- **No age/size eviction for replaced files within a session**: stale variants
  of replaced images linger until the next startup sweep (bounded by policy).
