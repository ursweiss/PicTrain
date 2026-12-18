# Testing

PicTrain has three test tiers, plus a profiling test. Every code change ships
with tests; the full suite is not required for every tweak (see the tiered
strategy below).

## Commands

| Command | What it runs | Time |
| --- | --- | --- |
| `npm run test` | vitest + jsdom, all frontend unit tests | ~2s |
| `npm run test:rust` | `cargo test` — backend unit tests + large-folder profiling | ~4s |
| `npm run test:fast` | Both of the above (the Tier-2 default) | ~3s |
| `npm run test:related -- <file>` | vitest related to a file | ~1–2s |
| `npm run test:rust:related -- <module>` | cargo test for one module | ~1–2s |
| `npm run coverage` | vitest + v8 (frontend, thresholds enforced) + `cargo llvm-cov` (backend, `--fail-under-lines 70`) | ~3s |
| `npm run coverage:frontend` | vitest + v8 coverage only | ~3s |
| `npm run coverage:backend` | `cargo llvm-cov` only | ~30s |
| `npm run check:clean` | clippy `-D warnings` + vite build warning scan | ~30s |
| `npm run test:e2e` | embedded-WebDriver E2E (hidden window): viewer path + landing screen | ~5 min |
| `npm run test:e2e:viewer` | E2E viewer path only | ~4.5 min |
| `npm run test:e2e:landing` | E2E landing screen only | ~2 min |
| `npm run test:e2e:foreground` | E2E with a visible window (debugging) | ~5 min |

## Test tiers (by change size)

| Tier | When | What to run |
| --- | --- | --- |
| 0 — trivial | comments, copy, formatting, one-line CSS | none (or `npm run test:related -- <file>`) |
| 1 — small/local | one module, bug fix, small feature | `npm run test:related -- <file>` + `npm run test:rust:related -- <module>` |
| 2 — feature-level | new logic, new modules, cross-cutting | `npm run test:fast` |
| 3 — chrome/layout/behavior | chrome, overlay, thumbnails, viewer/landing behavior | Tier 2 + `npm run test:e2e:viewer` (+ `test:e2e:landing` if the landing screen changed) |
| 4 — phase complete / gate | before the user approves | `npm run test:fast` + `npm run test:e2e` |

Never run the E2E suites for Tier 0/1 changes — they build the release binary
(~25–40 s) and take ~4.5 min.

## Coverage

- **Frontend (vitest + v8)** — `npm run coverage:frontend` (or the `coverage`
  script). Current level (339 tests): **90.7% statements / 94.4% lines /
  79.1% branches / 91.6% functions**. Thresholds are enforced in
  `vite.config.js` (`include`/`exclude` + `thresholds`): **80% statements /
  80% functions / 80% lines / 70% branches** — the documented floor
  (target 80–90%, hard floor 70%). A run that drops below a threshold fails
  the build. Note `icons.js` is counted in the aggregate but has no per-file
  row in the text reporter (a v8 quirk with the raw SVG imports). The weakest
  spots are the `main.js` wiring (the bootstrap/invoke glue) and the
  settings-modal branch coverage.
- **Backend (Rust)** — `npm run coverage:backend` — `cargo llvm-cov` (installed
  as an explicit opt-in, pinned + `--locked` — see AGENTS.md). Current level
  (124 tests, latest run): **84.7% lines / 86.3% regions / 76.1% functions** (TOTAL).
  Threshold: `--fail-under-lines 70`. Per file (lines): `image_list` 97.8%,
  `large_profile` 100%, `settings` 98.3%, `slideshow` 95.5%, `thumb_worker`
  93.9%, `thumbnails` 90.3%, `window_state` 95.4% — all above the floor. The thin
  `commands/` wrappers report **0%** (no unit tests; exercised via the E2E
  path, which is not instrumented — llvm-cov makes that gap visible, not
  fixed). `lib.rs` (the app entry: CLI args, command registration, GTK
  wiring) reports 45.1% lines and `main.rs` 0% (3 lines, calls
  `pictrain_lib::run`).

## The profiling test

`src-tauri/src/large_profile.rs` (runs under `cargo test`) generates a
synthetic folder of **1200 images** in a temp dir and measures, printing the
numbers (visible with `-- --nocapture`):

- scan + natural sort of 1200 images — **~2 ms** (1.7 µs/image)
- 1200 cold-cache thumbnails — **~1.1 s** (~1.0 ms/thumbnail, tiny 64×48 PNGs)
- 1200 warm-cache thumbnails — **~7 ms** (~0.01 ms/thumbnail)
- (Preview profiling was removed along with the preview pipeline.)

The assertions are generous guards against pathological regressions; the
timings are the actual deliverable. Re-run with:

```bash
cargo test --manifest-path src-tauri/Cargo.toml -- --nocapture large
```

## E2E (embedded WebDriver)

The E2E suite is the only test that exercises the real window — idle timer,
native pointer-leave events, real rendering — and the only thing that can
verify the chrome, the landing screen and the viewer end-to-end on this
platform (pure Wayland, KDE Plasma 6.8.3, no X11). See the "GUI testing"
section of AGENTS.md for how it works (hidden window, embedded server,
fixture generator). The fixture folder mixes generated PNGs with one
committed HEIC binary (`fixtures/heic/photo4.heic`, PT-23 — pure Node cannot
synthesize HEIC), copied by the generator on every run. It cannot drive
native dialogs or OS-level drag & drop —
those are covered by the mocked vitest integration suite (`src/main.test.js`).

```bash
npm run test:e2e:viewer   # viewer path only (background)
npm run test:e2e:landing  # landing screen only (background)
npm run test:e2e          # both
```

## What is not tested (honest list)

- The native Open / Open-folder dialogs (OS-native; mocked in vitest).
- OS-level drag & drop from the file explorer (vitest + manual).
- Fullscreen window state (no `tauri-plugin-window`; core API only).
- OS light/dark appearance changes (the theme attribute is asserted as a
  valid value instead).
- Raw format decoding (not implemented yet — postponed).
- HEIC variants without real-world samples (10-bit, HDR gain maps): the
  committed fixture is 8-bit SDR; heifer's upstream conformance covers the
  rest (Phase-0 corpus gap).
- The thin `commands/` wrappers (`images`, `settings`, `cache`,
  `thumbnails`, `full-images`) have **no unit tests** — they report 0% coverage in
  the `cargo llvm-cov` report. Their only coverage is the E2E path (the real
  binary, driven by the embedded WebDriver), which is not instrumented.
