# PicTrain — Development process

The canonical runbook for getting a change onto `main`: worktrees,
branches, tests, commits, PRs, CI gates, merges, cleanup (PT-43).
Audience: the maintainer and the AI agents assisting them — the
development-side twin of [release.md](release.md). The underlying
model (why `main` is the only long-lived branch, branch protection,
squash-only policy) lives in [workflow.md](workflow.md); this file is
the procedure.

## Principles

- **Worktree-first, before the first edit.** Non-trivial work starts
  by creating a worktree + branch (runbook step 1) — never by editing
  the main tree. The main checkout stays on `main`, clean, and is what
  the maintainer runs the app from (`npm run tauri dev`).
- **Agents never push to `main`.** Branch protection's admin bypass
  (`enforce_admins: false`) is a deliberate fast path for the
  maintainer's own Tier 0/1 changes — never for agent work. When in
  doubt, take the PR path; it costs minutes, the bypass costs trust
  in the gate.
- **Propose-and-approve** (the same rule as release.md D11): commit,
  push, PR, merge and cleanup happen only on an explicit approval, or
  when the instruction covers them up front ("implement PT-43
  end-to-end" pre-authorizes the whole runbook). Approval points are
  marked **[P]** below.
- **The PR title is the changelog entry.** The squash-merge commit is
  generated from it (git-cliff). It must be a valid Conventional
  Commits header *at creation* — the `pr-title.yml` lint is advisory
  and will not block a bad merge.
- **CI is a backstop, not the gate.** CI runs the Fast tier only.
  E2E and coverage are local obligations (AGENTS.md "Testing tiers");
  the merge proposal is made only after the right tier ran green
  locally.

## The runbook

`[P]` = approval point — the agent makes a brief proposal and waits.
A pre-authorized instruction grants the approvals as the runbook
proceeds. Steps run in order.

| # | Step | Commands / notes | Who |
|---|---|---|---|
| 0 | Plan — on `main`, before the worktree | Read the ticket; decide scope and testing tier (AGENTS.md); write/update the plan doc in the **main checkout's** `plans/` — never inside the worktree (see "Plans & local artifacts"). Naming: `<UTC timestamp>_<ticket-slug>.md`. Tier 0/1 skips this step. | agent |
| 1 | Worktree + branch — **before any edit** | `git worktree add ../PicTrain-<topic> -b <branch>` → `npm ci` inside. Branch naming per [workflow.md](workflow.md): `feat/<topic>`, `fix/<topic>`, `agent/<pt-n>`. Verify: `git branch --show-current` is not `main`. | agent |
| 2 | Implement | Follow the plan — the worktree does **not** contain it (gitignored): read it from the main checkout at `../PicTrain/plans/<file>` (the sibling naming guarantees the path; see "Plans & local artifacts"). Conventions per AGENTS.md: kebab/snake case, pure logic modules, tests ship with the change, no forbidden patterns. | agent |
| 3 | Verify per tier | T1 `test:related` + `test:rust:related` · T2 `test:fast` + `check:clean` · T3 + `test:e2e:viewer` (+ `test:e2e:landing` if the landing screen changed) · T4 full `test:e2e`. All green before committing. | agent |
| 4 | **[P] — commit** | Conventional Commits, ticket in the subject (`feat(viewer): … (PT-26)`). The hooks run (pre-commit + commit-msg); never `--no-verify`. | agent after approval |
| 5 | **[P] — push + PR** | `git push -u origin <branch>` → `gh pr create` with the conventional title (= changelog entry) and a what/why body. | agent after approval |
| 6 | CI gate | `gh pr checks <n> --watch` — "Fast tier" (required; includes the branch-commit lint) and "PR title" (advisory, green by rule) both pass. Red → fix forward on the branch and push again (the stale run auto-cancels). | agent |
| 7 | **[P] — merge** | `gh pr merge <n> --squash --delete-branch` — or the maintainer merges from the UI and the agent picks up at step 8. | maintainer approves |
| 8 | Cleanup | `git worktree remove ../PicTrain-<topic>` · `git fetch --prune` · `git branch -D <branch>` (a squash-merge makes `-d` refuse) · confirm `main` contains the change (`git log main --oneline -3`) · report the result. | agent |

## Plans & local artifacts

`plans/` and `tmp/` are gitignored scratch space, local-only — agents
may use them freely (plan docs, progress notes, experiments,
screenshots). Nothing in them is ever committed, and nothing there is
part of the codebase.

**Write plan docs in the main checkout, before creating the
worktree.** Plans are the maintainer's rough personal log of what a
ticket set out to do — kept, not referenced later (the PR body is
written from the change itself). A worktree is deleted at cleanup
(step 8), and `git worktree remove` takes ignored files with it
silently: verified 2026-12-20, a gitignored file inside a worktree
does not block removal and is deleted with the directory — no warning,
no `--force` needed. A plan written inside a worktree therefore
vanishes at exactly the moment the runbook expects the agent to clean
up. The main tree is never removed, so plans made there survive the
whole lifecycle — and the plan in main *not* being updated at merge
time is expected and fine.

**The worktree does not contain the plan — read it from the main
checkout.** `git worktree add` checks out tracked content only, and
`plans/` is ignored, so a fresh worktree has no `plans/` directory
(verified 2026-12-20). That is a feature: the main tree's copy stays
the single source of truth. Work in a worktree reads the plan at
`../PicTrain/plans/` — the `../PicTrain-<topic>` naming convention
guarantees that relative path (tools that place worktrees elsewhere:
resolve the main checkout with `git worktree list`). Progress updates
to a plan go to that same main-tree copy — never create a second copy
inside the worktree.

Existing naming convention: `<UTC timestamp>_<ticket-slug>.md` — e.g.
`20261219T190738Z_pt30-dev-release-workflow.md`.

Progress notes and experiments in `tmp/` may live in the worktree —
they are ephemeral by nature. Anything in `tmp/` worth keeping (design
screenshots, repro notes) goes to the main tree's `tmp/`, or is copied
out before cleanup.

## Worktrees

- **One worktree = one branch = one unit of work** (workflow.md).
  Directory: a sibling of the repo, `../PicTrain-<topic>` — kebab-case,
  matching the branch topic. Never inside the repo: the main tree
  stays clean for `npm run tauri dev` and `npm run check`.
- **Fresh worktree = fresh `node_modules`**: `npm ci` before any test
  or build command.
- **Parallel worktrees contend on the shared `src-tauri/target/`**:
  serialize cargo-heavy steps, or give a worktree its own target dir
  (`CARGO_TARGET_DIR=src-tauri/target-<topic>`).
- **Tool shortcuts** — the git commands above are canonical and work
  for every agent tool. OpenCode sessions may use the built-in
  worktree tool and move the session into it; Orca worker setups
  manage worktrees through the orchestration skill (same
  one-worktree-one-branch rule; the orchestrator merges in sequence).

## Disk hygiene

`cargo` never garbage-collects `src-tauri/target/`: stale build dirs
from feature/profile combinations and lockfile drift accumulate over
time — this once reached ~100G and filled the disk. The crate-type
slim-down cut the per-build footprint ~8x, but growth still happens,
so `target/` is kept bounded by an explicit routine. There is no cron
and no background job; the check is tied to the work.

- **Check — `npm run disk`** (read-only, fast): measures
  `src-tauri/target` against a 25 GiB limit and exits non-zero when
  over. It only walks the tree — no build, no deletion. Run it at the
  quality gate and after heavy build sessions (E2E, bundle builds).
  Tune the limit with `PICTRAIN_DISK_LIMIT_GIB` or the constant in
  `scripts/disk-check.mjs` if the trend warrants it.
- **Cleanup — `npm run clean:target`** (rare, confirmed): a full
  `cargo clean` of `src-tauri/target`; the next build recompiles
  (~1–2 min here). It throws the warm cache away, so it is never run
  unilaterally — `npm run disk` reporting OVER LIMIT means the agent
  asks the maintainer first. Preview with
  `cargo clean --manifest-path src-tauri/Cargo.toml --dry-run`.
- **After a release** ([release.md](release.md)): once a **final**
  release is published, run `npm run clean:target` regardless of size —
  release/bundle work leaves the largest artifacts behind, and a final
  release is the natural reset point. For **RCs**, run `npm run disk`
  and clean only if over the limit: RCs can be frequent, and the check
  catches real growth without a forced clean (and rebuild) each time.
- **Worktrees:** each worktree has its own `target/`; `npm run disk`
  measures the current checkout's. Merged worktrees are removed by the
  runbook (step 8), taking their `target/` with them.

## Trivial changes (Tier 0/1)

Comments, copy, formatting, one-liners may go straight to `main` —
but only on an **explicit maintainer instruction** ("push this
straight to main"). An agent never chooses that path on its own.
Tier 0/1 changes also skip planning and the worktree — no plan doc,
no runbook. Hooks + the CI push-run are the backstop, as workflow.md
documents.

## Failure paths

- **Fast tier red**: fix forward on the branch (new commit, or amend
  + force-push the PR branch) and push — `ci.yml`'s concurrency
  cancels the stale run. Never merge red.
- **PR title lint red**: retitle (`gh pr edit <n> --title "…"`) — the
  `edited` trigger re-lints without a push.
- **Branch stale vs `main`**: rebase onto `main`, force-push the PR
  branch (the force-push protection covers `main` only). Linear
  history is required — never a merge commit.
- **`gh pr merge` refuses**: check the squash-only policy and that
  the branch still exists on the remote (`git fetch --prune` first).
- **A worktree got stuck** (build lock, half-done state): confirm the
  work lives on the remote branch (or is reproducible), then
  `git worktree remove --force` + `git branch -D`.

## Multi-agent work

The runbook above is the single-agent path. For parallel work, the
orchestration skill fans changes out across Orca workers — each in
its own worktree/branch, the orchestrator merging in sequence
(workflow.md "Branch conventions"). Every worker still follows this
runbook for its own branch; merges happen one at a time.

## Tooling reference

| What | Command |
|---|---|
| Worktree | `git worktree add ../PicTrain-<topic> -b <branch>` / `git worktree remove <dir>` |
| PR | `gh pr create` / `gh pr view` / `gh pr edit <n> --title …` |
| CI wait | `gh pr checks <n> --watch` |
| Merge | `gh pr merge <n> --squash --delete-branch` |
| Cleanup | `git fetch --prune` · `git branch -D <branch>` |
| Disk size check | `npm run disk` (see "Disk hygiene") |
| Target cleanup | `npm run clean:target` (full `cargo clean`) |
| Test tiers | AGENTS.md "Testing tiers" |
| Model & policy | [workflow.md](workflow.md) |
| Release procedure | [release.md](release.md) |
