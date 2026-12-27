# Design

## Context

See proposal.md — Why. Current state that shapes the approach:

- `AGENTS.md` is the agent contract every session reads first; process
  conventions live there, procedures in `docs/development.md`, model and
  policy in `docs/workflow.md`.
- Durable process decisions are recorded as ADRs (ADR-00005 commits,
  ADR-00010 branching, ADR-00011 planning-is-OpenSpec); the ADR index
  currently ends at 00011, so this change adds 00012.
- Tuff references already exist in committed docs (`docs/known-issues.md`
  tracks PIC-1/PIC-2 with instance URLs; the commit-message convention
  already shows a `(PIC-1)` subject example) — the instance URL is
  therefore not a new disclosure.
- Tuff project: instance `whity.mooo.com:8787`, workspace `dev`, project
  PicTrain, key `PIC`, id `01a2b831-563b-732f-a06a-7d144e12eaf0`.
  Tuff is internal-only (authenticated); the MCP server is a user-level
  install, so its presence in an agent's tool catalog is the natural
  availability signal.
- The task floats a gitignored root marker file as the availability
  mechanism, or a better solution.

## Goals / Non-Goals

**Goals:**

- One authoritative, cheaply-checkable set of Tuff conventions for every
  agent working in this repo, in the file every agent reads first.
- A zero-cost availability rule: an agent without Tuff MCP loses nothing
  and wastes no time; an agent with it knows exactly which project to use.
- Make `PIC-*` unambiguous everywhere it can appear (prompt, commit, PR,
  known-issues tracking).

**Non-Goals:**

- No GitHub-issue ↔ Tuff sync (future work; gets its own Tuff task).
- No Tuff-side configuration in this change: Tuff-side agent instructions
  are workspace-wide, not project-scoped (maintainer's review decision),
  so they must stay general — see decision 7. The Tuff MCP surface is
  project-scoped anyway; the workspace-level doc is a manual Tuff-UI step.
- No enforcement machinery (hooks/CI cannot check tracker usage; the
  convention lives in docs + ADR like every other process rule here).
- No change to the OpenSpec workflow itself (ADR-00011 stands).

## Decisions

### 1. Availability = MCP-catalog presence, fail-soft — no marker file

Documented rule: Tuff MCP tools present in the agent's tool catalog ⇒
Tuff available. Absent ⇒ skip every Tuff step silently; never probe,
never retry, never ask the user. First Tuff call fails with
auth/not-found ⇒ Tuff is effectively unavailable for that session: skip
Tuff, note it where the work is reported (task comment / PR body).

- **Alternative rejected — gitignored marker file** (e.g. `.tuff` at the
  repo root, the task's own suggestion): (a) redundant — the catalog check
  is zero-I/O and answers the exact question ("can I reach Tuff?");
  (b) gitignored files do not travel to `git worktree add` checkouts, so
  the marker would be missing in exactly the worktrees agents work in —
  false negatives plus per-worktree setup friction; (c) the residual risk
  it guards (an agent that happens to have Tuff MCP configured while
  working a non-internal fork) is covered by the fail-soft rule and by
  maintainer review of any new task. The task explicitly allows dropping
  the idea for a better solution.
- **Alternative rejected — env var gate** (`PICTRAIN_INTERNAL=1`): same
  redundancy as the marker, plus per-session setup cost and a second
  thing to keep in sync with reality.

### 2. New ADR-00012 — Tuff is the internal task tracker

A durable process decision (tracker choice, `PIC-*` handle semantics,
availability rule) — the ADR-00005/00010/00011 precedent. Per the no-
versions rule, the ADR names Tuff and the project key; operational
identifiers (instance URL, project id) live in the maintained file,
AGENTS.md. No existing ADR is superseded — ADR-00011 (planning is
OpenSpec) is orthogonal and stays: Tuff records *what* work exists,
OpenSpec plans *how* a change is built.

### 3. AGENTS.md as single source of truth; docs point, never repeat

All operational rules go in one new AGENTS.md section, "Task management
(Tuff)". `docs/development.md` gains a step-2 note + pointer;
`docs/workflow.md` only clarifies the existing "ticket slug" wording
(branch naming `agent/<ticket-slug>`). No rule is duplicated across
files — duplication is how these docs drifted before.

### 4. `PIC-<n>` semantics

Any `PIC-<n>` in a prompt, commit subject, PR title/body, or a
known-issues tracking line is a Tuff task handle; an agent reads it with
`read_task` before acting on it. The existing commit convention
(`feat(viewer): … (PIC-1)`) and `docs/known-issues.md` tracking lines
already use this shape — the change makes it explicit.

### 5. Planning-time related-task check

Runbook step 2 (OpenSpec proposal) gains: check Tuff for related open
tasks (search / list the project's tasks) and cite any found handles in
the proposal; skip when Tuff is unavailable (decision 1). This prevents
duplicate work against the Backlog and links plans to the tracker.

### 6. Postponed work becomes a Tuff task

Rule: any to-do that is decided-but-not-now, postponed, or "someday"
gets a Tuff task (Backlog list) when the decision is made — not just a
note in chat or a doc. This is the intake side of decision 5.

### 7. Tuff-side agent instructions are workspace-wide and general

Maintainer's review decision (2026-12-27): any Tuff-side "instructions
for agents" apply workspace-wide, not to PicTrain alone, so they must be
general — task-hygiene rules, `<KEY>-<n>` handle semantics in generic
form, the availability rule. Project-specific identifiers (instance URL,
workspace, project id, key `PIC`) and repo conventions stay in this
repo's AGENTS.md (decision 3); the two surfaces must not duplicate each
other and drift apart. The Tuff MCP surface is project-scoped
(`create_doc` requires a `project_id`), so the workspace-level document
is a maintainer step in the Tuff UI — this change records the boundary
only.

## Risks / Trade-offs

- **Docs-only, no enforcement** → same posture as every other process
  convention in this repo (hooks/CI cover commits and versions, not
  tracker usage); the ADR + AGENTS.md placement makes it visible to
  every agent session.
- **Internal URL/ids in a public repo** → already public in
  `docs/known-issues.md`; Tuff itself stays authenticated, so no access
  is disclosed. Accepted.
- **Tuff instance moves or is replaced** → the identifiers live in one
  AGENTS.md section + one ADR; updating them is a one-place edit (the
  ADR is superseded, per ADR rules).
- **Agents over-eagerly create Tuff tasks for trivia** → the rule is
  scoped to decided/postponed work, stated once, in the same section
  that defines the availability gate.

## Open Questions

None — both review questions are resolved: the GitHub-issue ↔ Tuff sync
Backlog task is deferred ("create it when that work is picked up"), and
the Tuff-side instructions question is settled by decision 7.
