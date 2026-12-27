# Design

## Context

See proposal.md — Why. Current state that shapes the approach:

- `openspec/specs/` (11 capabilities, 91 requirements) and `openspec/config.yaml` are committed; CI (`.github/workflows/ci.yml`, Fast tier) validates nothing spec-related. CI hardening invariants: deny-all permissions, SHA-pinned actions, no `${{ }}` inside `run:` blocks.
- devDependencies are all exact-pinned (no ranges) — the new devDep matches the style (ADR-00002).
- The openspec CLI here is a user-level standalone; the npm package `@fission-ai/openspec` publishes the same version line. CI cannot rely on a user-level install — the tool must come from the lockfile (`node_modules/.bin/`, same pattern as the existing `node_modules/.bin/commitlint` step).
- Insertion points: AGENTS.md "Conventions", docs/development.md "Trivial changes (Tier 0/1)", docs/release.md "Dependency review (required pre-release step)", docs/known-issues.md "How to use it → Re-checking".
- Repo convention after the ticket-reference purge: ADRs and docs carry no PT/PIC ticket references — ADR-00011 follows.

## Goals / Non-Goals

**Goals:**

- A durable ADR record for the planning workflow (ADR-00011 + index row).
- A mechanical gate: invalid specs — or invalid in-flight change artifacts on a PR branch — fail CI.
- Close the tier-skip drift hole with one convention rule.
- Put the two upgrade-sensitive mechanisms (plus the E2E latency assumption) on the existing revalidation paths.

**Non-Goals:**

- No pre-commit-hook wiring (the hook would depend on an unpinned user-level tool; CI is the gate).
- No spec→test coverage tooling (deferred until archived changes show real drift).
- No AGENTS.md restructuring (separate follow-up change, per the maintainer).
- No application code or capability behavior changes.

## Decisions

### D1 — CI validation: pinned devDep + `validate --all`

Add `@fission-ai/openspec` to devDependencies, exact-pinned (current published version — pinned in package.json, not here); add a Fast-tier step right after "Install frontend dependencies":

```yaml
- name: OpenSpec validation (specs + change artifacts)
  run: node_modules/.bin/openspec validate --all
```

`--all` rather than `--specs`: on PR branches it also validates the in-flight change's artifacts (structure), catching broken proposals/deltas pre-merge; on push-to-main with no active changes it reduces to specs-only. Placement among the cheap gates: a broken spec fails in seconds, before the test tier.

Alternatives: (a) `npm i -g` inside the step — unpinned per run, slower, against lockfile discipline; (b) a repo-local validation script — reimplements the validator and drifts from it; (c) pre-commit hook — covers only hook-enabled clones and adds a user-level tool dependency to every commit (rejected; proposal lists it as out of scope).

### D2 — ADR-00011: content and format

File `docs/adr/00011-planning-is-openspec.md`, established template (Status / Context / Decision / Consequences / Alternatives considered), retrospective note in the current style, **no versions, no ticket references**. Context: the `plans/` era (inconsistent naming/format, gitignored, vanished at worktree cleanup) → the migration (2026-12-27, fresh-context audit, verdict READY). Decision: planning is an OpenSpec change (explore → propose → [P] plan review → apply → verify + archive on the branch → PR); `openspec/specs/` = the current-behavior record; ADRs = durable decisions; `design.md` = per-change decisions; `plans/` retired. Consequences: committed plan history; ADR-aware generated artifacts via config rules; skill-per-step guarantee; worktree/PR flow unchanged. Alternatives: status quo (`plans/`); the community intent-driven schema (rejected during the migration: unendorsed, overlaps `proposal.md`); ADRs-only without specs (no accumulating behavior record). Index: one new row in `docs/adr/README.md`.

### D3 — Spec-drift rule: placement and wording

AGENTS.md Conventions, new bullet after "Testing":

> **Spec drift**: any commit that changes behavior — including Tier 0/1 direct-to-main commits — updates the affected capability spec (`openspec/specs/`) in the same commit. Specs must not lag the code.

docs/development.md "Trivial changes (Tier 0/1)": append one sentence pointing at the rule. Rationale: direct-to-main is the only path that bypasses both planning and spec updates; one rule closes the hole without adding ceremony.

### D4 — Revalidation checklist: content and placement

docs/release.md "Dependency review (required pre-release step)": one new numbered item — **stack-upgrade revalidation**: when a reviewed update touches tauri, the wdio stack, or GTK, re-validate (a) the hidden-window E2E override (`TAURI_CONFIG` `visible: false` — a visible-but-unfocused window failed on KDE), (b) the single-instance socket hand-off (socket naming, stale-socket healing, debug/release separation), (c) the E2E command-latency assumption (~5 s focus-hook stalls). Red → stop the release; fix or document first.

docs/known-issues.md: extend the "Re-checking" guidance with the same three mechanisms and a pointer to the release.md checklist — that file is the durable re-test log, the release.md item is the gate.

Why these three: they are the mechanisms the ADRs themselves flag as upgrade-sensitive (ADR-00004 and ADR-00008 both say "re-validate after upgrades"); nothing currently enforces that.

## Risks / Trade-offs

- [New devDep = extra install surface and audit target] → exact-pinned per ADR-00002; covered by `npm audit` in `deps:check`; dev-only, never bundled into the app.
- [CI step adds runtime] → sub-second validation, placed before the test tier (fails fast).
- [ADR-00011 is process-level, not application-level] → consistent with the existing process ADRs (00005, 00010); the index keeps them distinguishable.
- [Drift rule is a convention, not mechanically enforced for direct-to-main commits] → accepted: CI spec validation checks structure, not code-vs-spec sync; full enforcement would need scenario→test mapping (explicit non-goal until drift evidence exists).
- [`skip_specs` declaration] → visible in the change metadata; revisable via `openspec-update-change` if the maintainer disagrees at review.

## Migration Plan

Pure additive docs/CI change — no deployment, no data, no user-visible behavior. Rollback = revert the single squash-merge commit. Verification: `openspec validate spec-governance-hardening` and `openspec validate --all` pass; fresh `npm ci` with the new lockfile succeeds and `node_modules/.bin/openspec validate --all` runs green locally; the PR's Fast tier proves the new CI step works in CI.
