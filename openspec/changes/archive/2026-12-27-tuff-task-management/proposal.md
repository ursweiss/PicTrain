# Proposal

## Why

PicTrain has no internal task management: postponed to-dos, known issues
and future work live scattered in `docs/known-issues.md`, git history and
chat. Tuff has been adopted as the internal tracker (project PicTrain, key
`PIC`), but agents working in this repository do not know it: nothing tells
them when to use Tuff, which MCP/workspace/project to use, what a `PIC-*`
handle means, or how to cheaply detect that Tuff is unavailable — it is an
internal-only service, and public clones must not waste time probing for
it. GitHub-issue sync into Tuff is planned but not yet done, so the
conventions need to be established now. (PIC-3)

## What Changes

- **AGENTS.md — new section "Task management (Tuff)"**: Tuff as the single
  internal task tracker; the availability rule (Tuff MCP tools present in
  the agent's catalog = available, otherwise skip silently — no probing;
  first-call auth/not-found failure = fail-soft for the session); the
  workspace/project identifiers (instance URL, project key `PIC`, project
  id); `PIC-<n>` handle semantics for prompts, commits and PRs; the rule
  that postponed/to-do work becomes a Tuff task; the planning-time check
  for related tasks.
- **AGENTS.md — Workflow section**: step 2 (planning) gains the related
  Tuff-task check.
- **docs/development.md**: runbook step 2 note — check Tuff for related
  tasks while planning and cite handles in the proposal; pointer to the
  AGENTS.md section.
- **docs/workflow.md**: clarify that the "ticket slug" in branch naming
  refers to the Tuff `PIC` handle.
- **New ADR-00012 — Tuff is the internal task tracker** + index entry:
  durable process decision, per the ADR-00005/00010/00011 precedent.
- **No marker file**: the task floated a gitignored "internal client"
  marker; the MCP-catalog check is strictly cheaper and more accurate, and
  a gitignored file would not travel to fresh worktrees anyway. The
  rejected alternative is recorded in design.md.

No code, no app behavior, no dependencies change.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. This is a pure process/documentation change: no app-behavior spec
changes, so the change declares `skip_specs: true` in `.openspec.yaml`
(same treatment as the archived `spec-governance-hardening` change).

## Impact

- Files: `AGENTS.md`, `docs/development.md`, `docs/workflow.md`,
  `docs/adr/00012-*.md`, `docs/adr/README.md`, plus this change's
  artifacts.
- No code/API/test impact; verification is documentation-level
  (`openspec validate`, Fast tier + clean build as the CI baseline).
- Follow-ups proposed at review, outside this change: a Tuff Backlog task
  for the future GitHub-issue ↔ Tuff sync; optionally a Tuff-side "For
  agents" project document mirroring the conventions.

**ADR impact**: new ADR-00012 (Tuff is the internal task tracker); no ADR
superseded. ADR-00011 (planning is OpenSpec) is unaffected — Tuff records
*what* work exists, OpenSpec plans *how* a change is built.
