# ADR-00008 — Single-instance hand-off over a unix socket (Linux)

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since the single-instance hand-off landed (later re-scoped).*

## Context

On Linux, a second launch of PicTrain must not open a competing instance —
it should hand its arguments (folders/images to open) to the running
instance. The app sets `enableGTKAppId` so the Wayland app id matches the
installed desktop entry; that flag has a side effect: GApplication registers
on the session bus, so a second process would (a) exit after triggering a
remote activate that re-runs setup and opens a second, empty window, and
(b) lose its `%F` file arguments entirely (activate carries no payload).

## Decision

A second launch forwards its argv over a **unix socket in `$XDG_RUNTIME_DIR`**
before Tauri init and exits; the primary instance receives it and opens a
new window for the handed-off folder/images. Implemented in
`single_instance.rs` (single-instance semantics + "open a folder in a new
window"), Linux-only for now; capability permissions cover the hand-off
windows (`main-*`).

## Consequences

- No new dependency (std unix sockets) and no new plugin (ADR-00009).
- Second launches are instant and side-effect-free; no empty-window
  artifact, no lost arguments.
- `$XDG_RUNTIME_DIR` is standard on Linux desktops — a safe assumption.
- macOS/Windows single-instance behavior is not covered by this mechanism
  (platform semantics differ); documented where relevant, revisited only on
  demand.

## Alternatives considered

- **Flag alone (`enableGTKAppId` without hand-off)**: rejected — the
  GApplication side effect produces the empty-window and lost-arguments
  behavior above.
- **Tauri single-instance plugin**: rejected by default — a new production
  plugin surface for what a small std-socket module covers (ADR-00009).
- **Lockfile-based single instance**: rejected — detects a second launch but
  provides no channel to hand arguments over.
