# ADR-00003 — Pure-logic module split

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since project start.*

## Context

Most of PicTrain's logic — sorting, slideshow order/repeat, settings merging,
thumbnail scheduling, cache policy, HEIC handling, keybinding resolution,
wrap-around state — is testable without a display, a webview, or the Tauri
runtime. Tauri apps naturally tempt code to mix business logic with command
plumbing and DOM access, which makes it untestable without the full app
harness.

## Decision

Pure logic lives in modules free of Tauri/DOM/IO dependencies:

- Backend (Rust): `image_list`, `settings`, `slideshow`, `thumbnails`,
  `thumb_worker`, `cache_policy`, `heic`, `full_images`, `window_state`,
  `system_locale`; `power.rs` splits the same way (pure state machine +
  cfg-gated platform I/O).
- Frontend (JS): `state`, `settings`, `shortcuts`, `slideshow`, `viewer`,
  `thumbnails`, `landing`, `overlay`.

Thin Tauri command wrappers (`src-tauri/src/commands/`) and DOM wiring stay
at the edges; heavy commands are async and queue onto bounded pools — no
blocking work on the main thread.

## Consequences

- The bulk of logic is unit-tested without a webview: cargo test +
  vitest/jsdom.
- Command wrappers are thin and carry ~0% unit coverage — their coverage
  comes from the E2E path (uninstrumented); `cargo-llvm-cov` makes that
  visible, it does not fix it. Accepted trade-off.
- Platform I/O sits behind pure state machines or cfg-gated modules:
  testable logic, swappable I/O, no platform code inside business rules.
- New features must follow the split: logic in a pure module with tests;
  I/O at the edge.

## Alternatives considered

- **Logic inside Tauri commands** (common in small Tauri apps): rejected —
  untestable without a full app/webview harness; every test would need the
  slow E2E route.
- **Integration-test-first** (rely on E2E as the main net): rejected — E2E
  is slow (minutes), Wayland-limited, and reserved for chrome/behavior
  (testing tiers 3+). It never substitutes for unit tests.
