# ADR-00005 — Conventional Commits, squash-merge-only

**Status**: Accepted

*Recorded retrospectively (2026-12-27); message rules enforced since their adoption, squash-merge practice since project start.*

## Context

Changelog and release notes must be generated from history without manual
curation — hand-written notes drift and diverge from what actually shipped.
The PR title and commit messages are the user-visible record of the project.

## Decision

- **Conventional Commits**: `<type>(<optional scope>): <subject>` (≤ 100
  chars; types: feat, fix, docs, style, refactor, perf, test, build, ci,
  chore, revert), enforced by the commit-msg hook (commitlint) and a
  pre-merge PR-title lint in CI.
- **Squash-merge-only**: a PR becomes one commit on `main`; its title becomes
  that commit — and therefore the changelog entry.
- The changelog is **generated, never hand-written**: git-cliff renders
  `CHANGELOG.md` from the commits per `cliff.toml`; the GitHub release body
  comes from the same source, so notes and changelog can never diverge.
- `BREAKING CHANGE:` footers drive SemVer major bumps; ticket references go
  in the subject when one exists.
- Git-generated messages (merge/revert/semver-only) are skipped automatically.

## Consequences

- Changelog, release notes, and history are consistent by construction.
- Agents must write a conventional PR title at creation — CI's PR-title lint
  is advisory, so the title has to be right the first time.
- Bypass exists (`--no-verify`) but is discouraged; CI guards are the
  mechanical backstop.
- Linear `main` history: one change = one commit = one changelog entry.

## Alternatives considered

- **Merge commits + hand-maintained changelog**: rejected — drift-prone, two
  sources of truth.
- **Rebase-merge**: rejected — PR commit noise maps poorly onto release
  artifacts; squash keeps `main` linear and releases clean.
- **Fully automated releases on merge (semantic-release style)**: rejected —
  releases here are tag-driven with an explicit, approval-gated runbook
  (ADR-00010, `docs/release.md`).
