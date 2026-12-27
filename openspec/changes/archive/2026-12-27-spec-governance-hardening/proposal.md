# Proposal

## Why

The OpenSpec migration (2026-12-27, audit verdict READY) left four governance gaps. The planning-workflow decision itself has no durable ADR record — its only written record is a local, gitignored plan doc. Nothing mechanically validates `openspec/specs/` in CI, so a broken spec can merge unnoticed. Tier 0/1 direct-to-main commits can change behavior without updating the affected spec — the one hole where specs can silently drift from code. And two documented mechanisms (the hidden-window E2E override, the single-instance socket hand-off) are known to be upgrade-sensitive but appear on no revalidation checklist, so a tauri/wdio/GTK update could break them silently.

## What Changes

- Add **ADR-00011 "planning is OpenSpec"** — the durable decision record for the spec-driven planning workflow that replaced the retired `plans/` flow, giving the migration the same ADR status as the other process decisions (ADR-00005 commits, ADR-00010 branches/releases).
- Add **CI spec validation**: `@fission-ai/openspec` as an exact-pinned devDependency (the version in use; matches the existing exact-pin style, ADR-00002) plus a Fast-tier step in `.github/workflows/ci.yml` running `openspec validate --all` after `npm ci`, before the test tier. On PR branches this also validates in-flight change artifacts (proposal/specs/design/tasks structure).
- Add a **spec-drift rule** to AGENTS.md (Conventions) and docs/development.md (Trivial changes): any commit that changes behavior — including Tier 0/1 direct-to-main commits — updates the affected capability spec in the same commit.
- Add a **stack-upgrade revalidation checklist** to docs/release.md (dependency-review step) and docs/known-issues.md (re-checking guidance): on tauri/wdio/GTK upgrades, re-validate (a) the hidden-window E2E override, (b) the single-instance socket hand-off, (c) the E2E command-latency assumption (~5 s stalls).
- No application code changes; no behavior change to any capability.

## Capabilities

### New Capabilities

None — this change is process/docs/CI only.

### Modified Capabilities

None — no requirement in `openspec/specs/` changes. The change declares `skip_specs` (no delta files).

## ADR impact

**New: ADR-00011** (planning is OpenSpec) + its index row in `docs/adr/README.md`. No existing ADR is modified or superseded. Per the config rule, ADR-00011 lands in the same change.

## Out of scope

- AGENTS.md slimming/optimization pass — a separate follow-up (the maintainer asked for it after this change).
- Spec→test coverage tooling (scenario-to-test mapping) — deferred until a few archived changes show real drift; building it now is speculative.
- Wiring `openspec validate --archived` into the pre-commit hook — rejected: the hook would gain a dependency on a user-level tool the repo does not pin; CI is the mechanical gate.
