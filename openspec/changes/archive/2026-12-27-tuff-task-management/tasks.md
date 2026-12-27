# Tasks

Testing tier: **Tier 2 baseline** (cross-cutting process/docs change; the
highest tier that applies — no code, so `test:fast` + `check:clean` are the
CI-equivalent gate; no E2E/coverage obligation).

## 1. ADR-00012

- [x] 1.1 Write `docs/adr/00012-tuff-internal-task-management.md` per the
  template in `docs/adr/README.md` (Status/Context/Decision/Consequences/
  Alternatives considered; no versions, no instance URLs — identifiers
  live in AGENTS.md). Verify: file exists with all five sections.
- [x] 1.2 Add the 00012 row to the ADR index
  (`docs/adr/README.md`). Verify: index table lists 00012 and the link
  resolves.

## 2. AGENTS.md — single source of truth

- [x] 2.1 Add the "Task management (Tuff)" section (placed next to the
  Workflow/Commit-messages conventions it feeds). It must state: Tuff as
  the internal task tracker; the availability rule (Tuff MCP tools present
  in the agent's catalog = available, otherwise skip silently — no
  probing, no retry; first-call auth/not-found failure = fail-soft for the
  session); the identifiers (instance URL, workspace `dev`, project
  PicTrain, key `PIC`, project id); `PIC-<n>` handle semantics (prompt /
  commit / PR / known-issues → `read_task` before acting); postponed or
  to-be-decided-later work becomes a Tuff task; planning-time check for
  related tasks. Verify: every element present, no rule duplicated in
  other docs.
- [x] 2.2 Extend the Workflow section's step 2 (plan as OpenSpec change)
  with the related-Tuff-task check, pointing at the new section. Verify:
  step 2 mentions the check; the Commit-messages PIC example stays
  consistent.

## 3. Docs pointers (no duplication)

- [x] 3.1 `docs/development.md`: add the Tuff related-task note to runbook
  step 2 (check Tuff while planning; cite found handles in the proposal;
  skip when unavailable) with a pointer to the AGENTS.md section. Verify:
  note present, link resolves.
- [x] 3.2 `docs/workflow.md`: clarify the branch-naming "ticket slug" as
  the Tuff `PIC` handle. Verify: wording updated, no other behavior
  changed.

## 4. Verification

- [x] 4.1 `openspec validate tuff-task-management` passes.
- [x] 4.2 `npm run test:fast` and `npm run check:clean` green (Tier 2
  baseline; same gates CI runs).
- [x] 4.3 `npm run check` (pre-commit hygiene) green.

## Workflow follow-up

- Commit (conventional, `PIC-3` in the subject), push, PR — per the
  runbook's [P] approval points.
- Verify vs. this change + archive **on the branch before the PR**
  (`openspec-archive-change`; specs skipped, so only the change moves to
  `openspec/changes/archive/`).
- Review decisions (2026-12-27): the GitHub-issue ↔ Tuff sync Backlog
  task is **deferred** — create it when that work is picked up. Tuff-side
  agent instructions are **workspace-wide and general** (design.md
  decision 7) — a maintainer step in the Tuff UI; the MCP surface is
  project-scoped.
