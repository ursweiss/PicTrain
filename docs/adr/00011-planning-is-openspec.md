# ADR-00011 — Planning is OpenSpec

**Status**: Accepted

*Recorded during spec-governance hardening; the decision has been in effect since the OpenSpec migration (2026-12-27).*

## Context

PicTrain planned changes with custom per-ticket plan docs in a gitignored `plans/` directory. The flow worked but was inconsistent — naming, structure and depth varied per plan — and plans were local-only (never committed; history survived only indirectly). Because `git worktree remove` silently deletes ignored files, plans had to be written on `main` before a worktree was created, a constraint the whole flow was organized around. A standardized replacement was evaluated and migrated to in four phases, validated by a fresh-context audit (verdict READY).

## Decision

Planning is an OpenSpec change. Every non-trivial change is proposed, reviewed, implemented, verified and archived through OpenSpec:

- `openspec/specs/` records how the system behaves today (per-capability behavior contracts); archived changes merge their spec deltas into it.
- `openspec/changes/<name>/` holds one planned change (proposal, spec deltas, design, tasks). Changes are committed artifacts that travel with the branch and are archived on the branch, before the PR.
- Durable architectural decisions live in `docs/adr/` (this directory); per-change decisions live in the change's `design.md`.
- The maintainer approves the plan (proposal/design/tasks) before implementation; the skill-per-step table in AGENTS.md guarantees the right OpenSpec skill per workflow step.
- The `plans/` flow is retired: existing plan docs stay local as history, never committed. Trivial changes (Tier 0/1) skip planning.

## Consequences

- Plan history is committed and durable — every change leaves a permanent record (proposal → archive), visible to any clone or agent.
- Generated artifacts inherit project constraints and ADR consultation via `openspec/config.yaml` rules.
- The worktree/PR flow, approval gates and testing tiers are unchanged — only the planning artifact and its lifecycle change.
- Cost: a planning ceremony for non-trivial work; offset by the standardized structure the old flow lacked.

## Alternatives considered

- **Status quo (custom plan docs)**: worked but inconsistent (naming/format), local-only, and coupled to a worktree-cleanup workaround. Rejected.
- **Community intent-driven OpenSpec schema**: captures change intent and ADRs, but is unendorsed, overlaps `proposal.md`, and adds a schema dependency. Rejected during the migration; the ADR convention covers the durable-decisions need.
- **ADRs only, without specs**: records decisions but keeps no accumulating record of current behavior and no per-change plan lifecycle. Rejected.
