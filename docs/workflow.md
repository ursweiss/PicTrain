# PicTrain — Workflow

How code gets onto `main`, and how `main` ships. This file is the
model and policy: branching, commits, PRs, CI and branch protection.
The step-by-step procedure agents follow (worktree-first runbook,
approval points, failure paths, cleanup) lives in
[development.md](development.md); the release path (tag-driven, RC
cycle, gated publish) is unchanged and lives in
[release.md](release.md). Planning is OpenSpec: every non-trivial
change is proposed, reviewed and archived against `openspec/specs/`
(the behavior contracts) — see AGENTS.md "Workflow" for the
skill-per-step mapping.

Context: small code base, one maintainer, development often in
dedicated AI-agent worktrees. The model keeps `main` as the only
long-lived branch and wraps it with short-lived work branches, CI
verification and a squash-only merge policy.

## The model

1. **`main` is the only long-lived branch** — releasable at any time
   (the CI release guard enforces tag↔version-file consistency at
   ship time).
2. **Non-trivial work happens on short-lived branches** —
   `feat/<topic>`, `fix/<topic>`, `agent/<ticket-slug>` — ideally
   merged within a day. **One worktree = one branch = one unit of
   work, planned as one OpenSpec change** (development.md step 2).
3. **Trivial changes (Tier 0/1: docs, copy, one-liners) go straight
   to `main`** — no ceremony where none is needed.
4. **PRs are the gate for contributor code** (and available to the
   maintainer for anything they want reviewed): CI runs, the PR title
   and the branch commits are linted, the PR is squash-merged, the
   branch is auto-deleted.
5. **Releases stay tag-driven** — the [release.md](release.md)
   runbook; release commits land directly on `main`. No release
   branches.

## Branch conventions

- **Naming**: `feat/<topic>`, `fix/<topic>`, `agent/<ticket-slug>` —
  kebab-case topic; where a ticket exists it is a Tuff task, and the
  slug derives from its handle `PIC-<n>` (AGENTS.md "Task management
  (Tuff)" — the prefix itself is not part of the convention; it may
  change).
- **Lifetime**: short — ideally merged within a day. Work that lives
  longer gets split; that is a signal to split the work, not to
  introduce a second permanent branch.
- **AI-agent worktrees**: a git worktree *is* a branch with a
  directory — one unit of work per worktree/branch; the orchestrator
  merges in sequence.
- **Concurrent builds**: worktrees share `src-tauri/target/` —
  parallel cargo builds contend. Serialize builds, or give each
  worktree its own target dir (`CARGO_TARGET_DIR`).

## Commits & pull requests

- **Conventional Commits** everywhere — enforced locally by the
  `commit-msg` hook and in CI (AGENTS.md "Commit messages").
- **The PR title is the changelog entry**: the squash-merge puts the
  PR title on `main`, and git-cliff generates `CHANGELOG.md` and the
  release notes from it. The PR title must therefore be a valid
  conventional header (`feat(viewer): …`). CI lints it pre-merge
  (`pr-title.yml`), and the branch's commits are linted too
  (`ci.yml`).
- **One feature per PR** — squash-only merges make "one feature, one
  commit" the mechanical norm.
- **Merge policy**: squash only (merge commits and rebase are
  disabled repo-wide); merged branches are auto-deleted (the local
  `git worktree remove` stays the orchestrator's job).

## CI

Two workflows verify every change (design + hardening notes are in
the files themselves):

| Workflow | Trigger | What it does |
|---|---|---|
| `ci.yml` | push to `main` + every PR | **Fast tier**: version consistency, `cargo fmt --check`, PR branch-commit lint, `test:fast` (vitest + cargo), `check:clean` (clippy `-D warnings` + vite scan) |
| `pr-title.yml` | every PR | lints the PR title — the squash-merge commit is the changelog entry |

What deliberately does **not** run in CI:

- **E2E** — needs a live desktop session; stays a local Tier 3/4
  obligation (AGENTS.md "GUI testing").
- **Coverage** — `npm run coverage` stays local.
- **Commit lint on direct pushes** — the push-to-`main` path is
  hook-enforced locally; a CI failure there could only be "fixed"
  with a history rewrite (forbidden).

**Dependabot PRs**: their title is fixed ("Bump …") and never
conventional — `pr-title.yml` shows red until the maintainer retitles
to `chore(deps): …` (the project's dependency-update convention; the
`edited` trigger re-lints without a push). The branch-commit lint
skips Dependabot. An un-retitled merge is still safe: `cliff.toml`
skips non-conventional commits, so the changelog can never be
polluted — the entry is just invisible.

Minutes are free (public repo).

## Releases

Unchanged — the runbook in [release.md](release.md): version
proposal, RC cycle, tag → draft release → gated publish. Release
commits (`chore(release): vX.Y.Z`) land directly on `main`; there
are no release branches.

## Branch protection

`main` is protected (configured via the API; the UI equivalent is
Settings → Branches):

- **Required**: a PR (no direct pushes for non-admins) + the
  **Fast tier** check green + linear history; no force-pushes, no
  deletions.
- **Deliberate bypass**: admins keep direct-push access — the Tier
  0/1 fast path. A bad direct push is still caught by the CI push
  run (visible, same-minute).
- **`PR title` is advisory, not required**: Dependabot's fixed title
  can never pass a required check; the retitle flow above keeps the
  convention alive. Promote it to required only if title discipline
  ever needs the hard gate.

## When to revisit

- **A released version needs patching** (or an updater with staged
  channels lands) → cut a `release/N` branch from the tag and
  backport fixes there; the policy goes into [release.md](release.md).
- **Work lives on a branch longer than ~a day** → split the work,
  don't introduce a second permanent branch.
- **Bad PR titles get merged anyway** → promote `PR title` to a
  required status check.
- **The branch-commit lint annoys contributors** → move it from the
  Fast-tier job to its own advisory check.
