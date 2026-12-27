# ADR-00004 — E2E via embedded WebDriver with a hidden window

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since the GUI-testing approach was settled.*

## Context

The project desktop is pure Wayland (KDE Plasma), no X11. There, AT-SPI does
not expose webview content, and global input injection and screen capture
are portal-gated — GUI automation via accessibility tree or pixel assertions
is **structurally impossible**, not a missing tool (documented dead end: do
not retry Orca/AT-SPI/screenshot approaches). The app still needs
verification in a real window: real rendering, the idle timer, native
pointer-leave events.

## Decision

- E2E uses the **embedded WebDriver route**: `tauri-plugin-wdio-webdriver`
  (test-only plugin, gated behind the `wdio` cargo feature, never in release
  builds; opens no port unless `TAURI_WEBDRIVER_PORT` is set) +
  `@wdio/tauri-service` + mocha. The driver talks to a server inside the app
  over localhost HTTP — the display is never touched.
- Test builds run with a **hidden window** (a `TAURI_CONFIG` override setting
  the main window `visible: false`): the window is created but never shown —
  no focus stealing, no taskbar entry. A foreground mode exists for
  debugging (it steals focus — only when you need to watch).
- The release test binary is built with the `custom-protocol` feature —
  without it Tauri assumes dev mode and loads the dev URL instead of the
  embedded frontend.
- `withGlobalTauri` stays **off** in production (the global API is a
  production security surface); E2E accepts the resulting ~5 s per-command
  stall in the service's focus hook as a known cost.
- Out of E2E scope (covered by vitest + manual): native dialogs, OS-level
  drag & drop, fullscreen window state, forced OS light/dark changes.

## Consequences

- Wayland-agnostic; no X11, no external driver binary, no display access.
- E2E is a local obligation (testing tiers 3–4), not CI: binary rebuild plus
  multi-minute runtime per suite.
- The hidden-window override is a Tauri-config trick a Tauri update could
  change — re-validate after upgrades (a visible-but-unfocused window did
  NOT work on KDE; `visible: false` does).
- Slower command loop (~5 s per element command) — accepted; the fix (full
  official stack + global Tauri API) trades a production security surface
  and needs explicit approval.

## Alternatives considered

- **Orca / AT-SPI / computer-use**: structurally unusable for webview content
  on this desktop — documented dead end.
- **Xvfb / an X11 session**: no X11 on the target desktop; rejected.
- **Visible test window by default**: steals focus and appears in the
  taskbar during automated runs; hidden by default, foreground on request.
