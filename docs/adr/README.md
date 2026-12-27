# Architecture Decision Records (ADRs)

Durable architectural decisions for PicTrain: short, immutable records of
**why** the system is shaped the way it is.

How the pieces relate:

- **Specs** (`openspec/specs/`) — what the system does today (behavior contracts).
- **ADRs** (this directory) — why lasting decisions were made, and which alternatives lost.
- **Change designs** (`openspec/changes/<name>/design.md`) — decisions for a single change, archived with it. An ADR is only for decisions that outlive one change.

## Format

- File: `NNNNN-short-slug.md` — five-digit number, sequential, never reused.
- Sections: **Status** · **Context** · **Decision** · **Consequences** · **Alternatives considered**.
- Status: `Accepted` · `Superseded by ADR-NNNNN` · `Deprecated`.
- One decision per ADR. Supersede, never edit history — the only allowed later edit is the Status line of a superseded ADR.
- Keep it short (half a page to a page): rationale over mechanics.
- A change that affects a decision updates the ADRs only by superseding; per-change decisions stay in the change's `design.md`.

### No versions in ADRs

An ADR **may** name the chosen technology; it **must not** name versions — versions age with every update and would force stale records or pointless supersessions. Current versions and pins live in the maintained files: `AGENTS.md`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `package.json`, `package-lock.json`, `docs/release.md`.

## Template

```markdown
# ADR-NNNNN — <title>

**Status**: Accepted

*Recorded retrospectively (<date>); the decision has been in effect since <origin>.*

## Context

<forces that made a decision necessary: constraints, environment, history>

## Decision

<the choice, stated plainly>

## Consequences

<what follows: obligations, trade-offs, what gets easier/harder>

## Alternatives considered

<options that lost, and why — this section is mandatory>
```

## Index

| # | Title | Status | Gist |
| --- | --- | --- | --- |
| [00001](00001-vanilla-js-no-framework.md) | Vanilla JS frontend, no framework, no TypeScript | Accepted | Plain ES modules + Vite; framework/TS need explicit approval |
| [00002](00002-exact-pin-dependency-policy.md) | Exact-pin dependency policy | Accepted | Exact pins + committed lockfiles; updates only on explicit instruction |
| [00003](00003-pure-logic-module-split.md) | Pure-logic module split | Accepted | Logic free of Tauri/DOM/IO → unit tests without a webview |
| [00004](00004-e2e-embedded-webdriver-hidden-window.md) | E2E via embedded WebDriver, hidden window | Accepted | In-app WebDriver server; AT-SPI/pixel automation unusable on pure Wayland |
| [00005](00005-conventional-commits-squash-merge.md) | Conventional Commits, squash-merge-only | Accepted | Commit messages generate the changelog; PR title = merge commit |
| [00006](00006-svg-icons-not-font-glyphs.md) | SVG icons, never font glyphs | Accepted | SVG files + `data-icon` markers; glyphs blocked by pre-commit |
| [00007](00007-heic-via-heifer-pure-rust.md) | HEIC decoding via heifer (pure Rust) | Accepted | No C libraries or external binaries for HEIC/HEIF |
| [00008](00008-single-instance-unix-socket.md) | Single-instance hand-off over unix socket | Accepted | Second launch forwards argv via a `$XDG_RUNTIME_DIR` socket (Linux) |
| [00009](00009-no-new-tauri-plugins-without-approval.md) | No new Tauri plugins without approval | Accepted | Minimal, capability-scoped plugin surface |
| [00010](00010-main-only-branch-tag-driven-releases.md) | main-only branch, tag-driven releases | Accepted | `main` releasable at any time; releases tag-driven; git writes need approval |
| [00011](00011-planning-is-openspec.md) | Planning is OpenSpec | Accepted | Spec-driven planning: changes via OpenSpec, decisions in ADRs, `plans/` retired |
| [00012](00012-tuff-internal-task-management.md) | Tuff is the internal task tracker | Accepted | `PIC-<n>` handles; postponed work → Tuff task; availability = MCP presence, fail-soft |
