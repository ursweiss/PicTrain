# ADR-00001 — Vanilla JS frontend, no framework, no TypeScript

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since project start.*

## Context

PicTrain is a performance-first, keyboard-driven image viewer and slideshow
app — no editing. The UI surface is modest: a viewer with zoom/fullscreen,
a thumbnail strip, a settings modal, a landing screen, an overlay/activity
bar. The heavy lifting (decoding, caching, folder scanning) is Rust in the
backend. At project start the frontend approach had to be chosen; project
rules since day one: no framework, no TypeScript, no build tooling beyond
Vite without explicit approval.

## Decision

The frontend is plain ES modules (vanilla JS) bundled by Vite. No JS
framework, no TypeScript, no additional build tooling.

## Consequences

- Minimal runtime overhead and bundle size; no framework upgrade churn and
  no UI-library security surface.
- Every frontend module is plain JS → unit-testable with vitest + jsdom
  without a webview (see ADR-00003).
- Component structure is hand-rolled (DOM construction in
  `src/components/*.js`); no component model, no reactivity framework —
  state changes re-render explicitly.
- Type safety does not span the IPC boundary: contracts are enforced by
  Rust `Result`-based commands plus frontend tests, not a compiler.
- Introducing a framework or TypeScript is an explicit, approved decision —
  never a drive-by change (forbidden pattern in AGENTS.md).

## Alternatives considered

- **React / Svelte / Vue**: more structure for larger UIs, but adds runtime,
  build complexity, and a dependency/update surface this app does not need
  at its scale. Rejected by project rule.
- **TypeScript**: better static guarantees, but a compile step and tooling
  chain for a codebase this size; tests plus typed Rust commands cover the
  gap. Rejected by project rule.
