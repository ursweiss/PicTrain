# ADR-00012 — Tuff is the internal task tracker

**Status**: Accepted

*Recorded during the Tuff task-management setup (PIC-3), 2026-12-27.*

## Context

PicTrain had no internal task management: postponed to-dos and known
issues were scattered across `docs/known-issues.md`, git history and
chat. Tuff — an internal, authenticated project-management service with
an MCP server — was adopted as the tracker. Agents working in this
repository needed to know when and how to use it; because Tuff is
internal-only, its use must fail soft for public clones and for agents
without the MCP configured. GitHub issues are not the tracker; a future
sync will import them into Tuff.

## Decision

Tuff is PicTrain's single internal task tracker.

- Work that is decided-but-not-now, postponed or "someday" becomes a
  Tuff task (Backlog list) when the decision is made — not a note in
  chat or a side doc.
- Task handles are `<KEY>-<n>` (project key + number; `PIC-<n>` in
  PicTrain). A handle in a prompt, commit subject, PR or tracking doc
  names a Tuff task; agents read it through the Tuff MCP before acting
  on it.
- Availability is decided by the presence of the Tuff MCP tools in the
  agent's tool catalog: absent → every Tuff step is skipped silently —
  no probing, no retries. A first-call auth/not-found failure degrades
  to the same state for that session.
- While planning a change (OpenSpec proposal), agents check Tuff for
  related open tasks and cite the handles they find.
- Operational identifiers (instance, workspace, project id) and the
  full convention live in AGENTS.md ("Task management (Tuff)"), per the
  no-versions rule; this ADR records the decision, not the addresses.
- Tuff-side agent instructions are workspace-wide and general;
  project-specific conventions live in the repo, never duplicated in
  both places.

## Consequences

- Work items have one discoverable home; known-issue tracking lines and
  commit/PR subjects can cite handles that resolve to real tasks.
- Public clones and contributors are unaffected: without the Tuff MCP
  the availability rule keeps every Tuff step from firing.
- No mechanical enforcement — the convention lives in docs and this
  ADR, like every other process rule here.
- The future GitHub-issue sync imports issues into Tuff rather than
  replacing it; that work gets its own task when picked up.

## Alternatives considered

- **GitHub issues as the tracker**: public and already in use for
  upstream bugs, but the team chose an internal tracker for all work;
  issue sync is planned as a future import. Rejected.
- **Gitignored "internal client" marker file** for availability:
  gitignored files do not travel to fresh worktrees — false negatives
  exactly where agents work — and the check is redundant: the MCP
  catalog is zero-I/O and answers the same question. Rejected.
- **Env-var gate**: same redundancy as the marker, plus per-session
  setup cost and a second source of truth. Rejected.
- **Convention in AGENTS.md only, no ADR**: AGENTS.md could carry it,
  but a durable process decision belongs in the ADR record (the
  ADR-00005/00010/00011 precedent), with AGENTS.md as the maintained
  operational file. Both.
