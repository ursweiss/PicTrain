# ADR-00010 — main-only branch, tag-driven releases

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since project start — the first final release shipped under this model.*

## Context

PicTrain is a small project with a single release line and no parallel
maintenance needs. Branch models like Gitflow add ceremony without payoff.
Releases must be reproducible, verified on real machines before going
final, and git-writing steps must stay under human control.

## Decision

- **`main` is the only long-lived branch** — releasable at any time; feature
  work happens in short-lived branches/worktrees that squash-merge back
  (ADR-00005).
- **Releases are tag-driven**: pushing `vX.Y.Z` triggers CI to build all
  bundles and open a draft GitHub Release. At least one RC pre-release
  (`vX.Y.Z-rc.N`) precedes every final release; RCs are verification
  artifacts, folded into the final's notes. Strict SemVer with an explicit
  bump table; release commits are `chore(release): vX.Y.Z`.
- **Git writes happen only on explicit approval or instruction**
  (propose-and-approve, `docs/release.md`): commit, tag, push, publish are
  approval points; an instruction may pre-authorize the whole runbook.
  Agents never push to `main` (the maintainer's direct-push bypass is the
  Tier 0/1 fast path, never agent work), never add/change remotes, never
  force-push; deletions need dedicated approval.
- Every artifact carries a Sigstore build-provenance attestation; the full
  process is the runbook in `docs/release.md`.

## Consequences

- `main` is always shippable; history stays linear and changelog-friendly.
- Releases are deliberate and verified: version guards in CI fail a bad tag
  before build cost; RCs catch platform issues before final.
- Human control over everything git-visible; agents prepare, propose, and
  execute on approval.

## Alternatives considered

- **Gitflow-style develop/release branches**: rejected — ceremony without
  need for a single-line project.
- **Agent-pushed releases end-to-end**: rejected — git writes are
  approval-gated; CI plus version guards are the mechanical backstop.
- **Release automation on merge (release-please style)**: rejected —
  tag-driven with an explicit runbook keeps release timing and RC discipline
  human decisions (ADR-00005).
