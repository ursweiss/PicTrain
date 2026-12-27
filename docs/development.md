# PicTrain — Development process

The canonical runbook for getting a change onto `main`: worktrees,
branches, planning (an OpenSpec change), tests, commits, PRs, CI
gates, merges, cleanup. Audience: the maintainer and the AI
agents assisting them — the development-side twin of
[release.md](release.md). The underlying model (why `main` is the only
long-lived branch, branch protection, squash-only policy) lives in
[workflow.md](workflow.md); this file is the procedure. Planning
itself is OpenSpec — `openspec/specs/` records how the system behaves
today; the skill-per-step mapping lives in AGENTS.md "Workflow".

## Principles

- **Worktree-first, before the first edit.** Non-trivial work starts
  by creating a worktree + branch (runbook step 1) — never by editing
  the main tree. The main checkout stays on `main`, clean, and is what
  the maintainer runs the app from (`npm run tauri dev`).
- **Plan as an OpenSpec change.** Inside the worktree, the plan is an
  OpenSpec change (proposal, spec deltas, design, tasks —
  `openspec-propose`), reviewed and approved by the maintainer before
  any implementation (runbook step 2). There is no plan doc in
  `plans/` anymore — that flow is retired ("Planning artifacts").
- **Agents never push to `main`.** Branch protection's admin bypass
  (`enforce_admins: false`) is a deliberate fast path for the
  maintainer's own Tier 0/1 changes — never for agent work. When in
  doubt, take the PR path; it costs minutes, the bypass costs trust
  in the gate.
- **Propose-and-approve** (the same rule as release.md): commit,
  push, PR, merge and cleanup happen only on an explicit approval, or
  when the instruction covers them up front ("implement the change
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
| 1 | Worktree + branch — **before any edit** | `git worktree add ../PicTrain-<topic> -b <branch>` → `npm ci` inside. Branch naming per [workflow.md](workflow.md): `feat/<topic>`, `fix/<topic>`, `agent/<ticket-slug>`. Verify: `git branch --show-current` is not `main`. | agent |
| 2 | **Plan — OpenSpec change** (**[P]** review) | `openspec-propose` in the worktree: proposal, spec deltas, design, tasks in `openspec/changes/<name>/` — a change may carry spec deltas for more than one capability. Design consults `docs/adr/README.md` and states the ADR impact (the config rules enforce both). While planning, check Tuff for related open tasks and cite the handles found in the proposal — skip when Tuff is unavailable (AGENTS.md "Task management (Tuff)"). **The maintainer approves the plan before implementation.** Tier 0/1 skips this step. | agent → maintainer approves |
| 3 | Implement | `openspec-apply-change` per the change's tasks. Conventions per AGENTS.md: kebab/snake case, pure logic modules, tests ship with the change, no forbidden patterns. | agent |
| 4 | Verify per tier | T1 `test:related` + `test:rust:related` · T2 `test:fast` + `check:clean` · T3 + `test:e2e:viewer` (+ `test:e2e:landing` if the landing screen changed) · T4 full `test:e2e`. All green before committing. | agent |
| 5 | Verify vs change + archive — **on the branch** | Manual verify (no verify skill installed): check the code against the change's specs + tasks; `openspec validate <change>`. Then `openspec-archive-change`: spec deltas merge into `openspec/specs/`, the change moves to `openspec/changes/archive/`. ADRs added/superseded + index updated in the same commit. **Before the PR — never after merge.** | agent |
| 6 | **[P] — commit** | Conventional Commits, ticket in the subject (`feat(viewer): … `). The hooks run (pre-commit + commit-msg); never `--no-verify`. | agent after approval |
| 7 | **[P] — push + PR** | `git push -u origin <branch>` → `gh pr create` with the conventional title (= changelog entry) and a what/why body. | agent after approval |
| 8 | CI gate | `gh pr checks <n> --watch` — "Fast tier" (required; includes the branch-commit lint) and "PR title" (advisory, green by rule) both pass. Red → fix forward on the branch and push again (the stale run auto-cancels). | agent |
| 9 | **[P] — merge** | `gh pr merge <n> --squash --delete-branch` — or the maintainer merges from the UI and the agent picks up at step 10. | maintainer approves |
| 10 | Cleanup | `git worktree remove ../PicTrain-<topic>` · `git fetch --prune` · `git branch -D <branch>` (a squash-merge makes `-d` refuse) · confirm `main` contains the change (`git log main --oneline -3`) · report the result. | agent |

## Planning artifacts

**The plan is an OpenSpec change.** Non-trivial work is planned as a
change under `openspec/changes/<name>/` (proposal, spec deltas, design,
tasks), created in the worktree (step 2), approved before
implementation, and archived on the branch (step 5) — the archived
change and the updated `openspec/specs/` land on `main` with the
squash-merge. Changes are committed artifacts: they travel with the
branch and survive worktree cleanup. (The retired `plans/` flow had to
plan on `main` first because `git worktree remove` silently deletes
gitignored files — verified 2026-12-20 — a constraint that no longer
applies to committed files.)

**`plans/` is retired.** The legacy plan docs (gitignored, local-only)
stay as they are: history, never a workflow step, never committed.

**`tmp/` remains scratch space** (experiments, screenshots). It may
live in the worktree — anything worth keeping (design screenshots, repro
notes) goes to the main tree's `tmp/`, or is copied out before cleanup.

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
  runbook (step 10), taking their `target/` with them.

## Trivial changes (Tier 0/1)

Comments, copy, formatting, one-liners may go straight to `main` —
but only on an **explicit maintainer instruction** ("push this
straight to main"). An agent never chooses that path on its own.
Tier 0/1 changes also skip planning and the worktree — no OpenSpec
change, no runbook. Hooks + the CI push-run are the backstop, as
workflow.md documents. A trivial change that alters behavior still
updates the affected capability spec (`openspec/specs/`) in the same
commit — AGENTS.md Conventions, "Spec drift".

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
its own worktree/branch, **one OpenSpec change each**, the
orchestrator merging in sequence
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
| OpenSpec status | `openspec list` · `openspec list --specs` · `openspec view` |
| OpenSpec validation | `openspec validate <change>` · `openspec validate --specs` |
| Model & policy | [workflow.md](workflow.md) |
| Release procedure | [release.md](release.md) |
