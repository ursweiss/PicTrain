# ADR-00009 — No new Tauri plugins without approval

**Status**: Accepted

*Recorded retrospectively (2026-12-27); scope reflects the current approved set (updater/process added by PT-54).*

## Context

Every Tauri plugin is production attack surface: it adds dependencies to
audit and pin, permissions in the capability files, and runtime surface in a
signed binary. The app's needs are covered by a deliberately minimal set;
features that could tempt a plugin (window state, single instance) are
implemented with core APIs or small pure modules instead.

## Decision

No new Tauri plugin without plan approval. The approved production set:

- **dialog** — open dialog (xdg-portal feature).
- **opener** — external links; capability-scoped to the exact hosts the
  About tab links to (GitHub, Ko-fi).
- **updater** — update delivery; every update bundle verified against the
  minisign public key in `tauri.conf.json` (PT-54).
- **process** — restart only (`process:allow-restart`).

`tauri-plugin-wdio-webdriver` is **test-only**: gated behind the `wdio`
cargo feature, never present in release builds, starts no port unless the
E2E harness sets it (ADR-00004). Capabilities stay minimal
(`capabilities/default.json`).

## Consequences

- Small, auditable permission set; every plugin addition is a deliberate,
  reviewed decision.
- Plugin-free features are built on core APIs or pure modules
  (`window_state.rs`, `single_instance.rs` — ADR-00008): more code, less
  surface.
- The updater's key verification is a mandatory part of the update path;
  dependency review (ADR-00002) covers plugin crates like any other.

## Alternatives considered

- **Per-need plugin adoption** (e.g. a single-instance plugin, window-state
  plugins): rejected by default — each adds surface requiring approval;
  small pure modules win where they fit.
- **Broader capability grants for convenience**: rejected — capabilities
  stay scoped per window and permission (opener is the model: URL-scoped).
