# PicTrain — Development runbook

The step-by-step procedure for working on this repository — written for AI
agents, valid for humans. The model and policy behind these steps live in
[workflow.md](workflow.md); the rules every agent must respect live in
[AGENTS.md](../AGENTS.md). Planning is OpenSpec (ADR-00011); durable
decisions live in [docs/adr/](adr/README.md).

## Session model — who runs which step

Agent context is a budget, and a planning or implementation conversation
burns it fast. The rule: **sessions are disposable; the worktree and the
task are the handoff media.** Never hand work to the next session as
conversation history — hand it as files (code, `openspec/changes/<name>/`,
`tasks.md`) and a task comment where a tracker is configured. The steps
below assume three roles:

- **Coordinator** — the session on the main checkout. Creates the worktree
  (step 1), spawns the phase sessions, relays the maintainer's decisions at
  the approval points, updates the task where a tracker is configured, and
  drives steps 5–6. It never implements or authors change artifacts (Tier 0
  trivial changes on explicit maintainer instruction aside).
- **Proposal session** — a fresh session in the change worktree; runs step
  2 and iterates with the maintainer until the plan is approved. Its
  conversation is disposable: the approved artifacts and the task comment
  ("plan approved", naming the change) carry everything the next session
  needs.
- **Implementation session** — a fresh session in the same worktree; runs
  steps 3–4 and pauses at phase gates. It bootstraps from AGENTS.md + the
  change folder only — never from the proposal conversation. Phase gates
  are the natural moments for a restart or a maintainer-initiated
  `/compact`.

**Launch rule — paths, not content.** Any session that launches another —
the coordinator spawning a proposal session, a proposal session spawning
the implementation session, any restart — writes the bootstrap brief to a
file and passes only a short prompt naming its path. A prompt never pastes
brief content: a long inline prompt string can break the launch, and the
orca-cli skill gives `--prompt` no file form for the same reason.

**Restart rule.** When a session approaches the context budget (≈500K by
default) or visibly struggles, it stops **at a task boundary**: write a
handoff note into `tasks.md` (done / tried-and-failed / next) and a task
comment where a tracker is configured, then a fresh session in the same
worktree continues from `tasks.md`. A task that fails verification twice
stops and hands off instead of retry-looping. Tasks flagged risky in
`tasks.md` may be given their own fresh session from the start. Restart
from disk beats compaction: code, artifacts and the tracker record survive
a restart; a summary of a bloated session does not.

## 0. Setup (once per clone)

```bash
scripts/setup-hooks.sh        # enable .githooks (pre-commit + commit-msg)
```

Read, in order: `AGENTS.md`, then this file. Before designing anything,
read the ADR index (`docs/adr/README.md`) — every Accepted ADR binds.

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

## 1. Worktree + branch, before any edit

**A brief-marked task is refined before this step** (AGENTS.md "Task
management (Tuff)" — lifecycle step 2). A brief-marked task is one whose
description is not yet a scope contract (PicTrain's Tuff has no standard
brief-marker label yet — see the lifecycle). Stop: refine its description,
get the maintainer's approval, and change no files until then. Only an
approved task reaches the steps below.

**`main` must be up to date before anything starts.** Fetch and
fast-forward the main checkout first; if it will not fast-forward (local
commits, divergence), stop and report — never branch from a stale `main`,
never force.

```bash
git fetch origin
git merge --ff-only origin/main    # in the main checkout
```

Then create the worktree with Orca so the work is visible in Orca
(AGENTS.md "Workflow" — other mechanisms only where Orca's are not
usable). The `orca` commands assume an Orca-managed terminal; outside one
on Linux use `orca-ide` (bare `orca` there is the GNOME screen reader):

```bash
orca worktree create --name <topic> --parent-worktree active   # add --agent/--prompt to launch the proposal session
```

- Branch naming: `feat/<topic>`, `fix/<topic>`, `agent/<ticket-slug>` —
  pass `--branch <name>` when the prefixed default does not match.
- One worktree = one branch = one unit of work. The main checkout stays on
  clean, up-to-date `main`.
- `--parent-worktree active` makes the change worktree an explicit **child
  of the main checkout** in Orca — change worktrees are always bound to
  main, never detached. Parentage is Orca lineage only: the Git base stays
  the repo default (`main`); never pass `--base-branch` unless deliberately
  stacking branches. `--no-parent` severs the lineage — for genuinely
  independent work only, never a change worktree.
- **Where Orca is not available** in the project's environment, fall back to
  plain git — the work then lives outside Orca's view; say so in the task's
  comments:
  `git worktree add ../PicTrain-<topic> -b feat/<topic>`.
- Trivial changes (Tier 0/1: docs, copy, formatting, one-liners) skip the
  worktree and the planning steps — direct to `main` only on explicit
  maintainer instruction, hooks on, and update the affected spec in the
  same commit if behavior changes.

## 2. Plan as an OpenSpec change, in the worktree

Run in a **fresh proposal session** (session model above). Use the
`openspec-propose` skill: proposal, spec deltas, design, tasks. The
proposal session is the only author of these artifacts: a maintainer
asking the coordinator to start work on a task authorizes the coordinator's
session-model actions (worktree, launch, relay) — never the coordinator
writing the artifacts itself.

- The change may carry spec deltas for more than one capability.
- Design decisions that depend on a library's capabilities cite a current
  documentation lookup — the project's docs MCP/tooling (e.g. Context7 for
  library docs, where configured), not training-data memory.
- `tasks.md` groups tasks under `## N. <phase>` headings — 2–5 coherent,
  cumulatively verifiable phases (a small change may have one). Each phase
  is a quality-gate unit (step 3); the plan review approves the phase
  breakdown too.
- The design consults the ADRs and states whether a new or superseding ADR
  is needed (per `openspec/config.yaml` rules). If yes, write it in the
  same change (`docs/adr/NNNNN-*.md` + index update).
- Check the project's task tracker (if one is configured — see AGENTS.md)
  for related open work and cite it in the proposal; never duplicate.
- Changes are committed artifacts that travel with the branch.

**The plan review is an approval point**: the maintainer approves the
proposal/design/tasks before any implementation.

## 3. Implement

Run in a **fresh implementation session** (session model above), launched
in the **same worktree** as the proposal session. Per the session model's
launch rule, the brief goes in a file and the prompt only names its path —
never paste brief content into `--prompt`, whose long inline string can
break the launch:

```bash
# 1. write the implementation brief to a file (your file tool)
# 2. launch with a one-line prompt naming the path
orca agent launch --worktree <selector> --agent <agent> \
  --prompt 'Read <brief-file-path> and implement the change tasks in order.'
```

The restart rule's fresh session uses the same command. Use the
`openspec-apply-change` skill: work the change's tasks in order.

- Before a task touches a library API, look it up: the project's docs
  MCP/tooling — e.g. Context7 (library docs), DeepWiki (a dependency's
  internals), where configured; web search only as fallback.
- Keep `tasks.md` status current as you go — it is the resume point for
  restarts.
- Conventions per AGENTS.md: kebab/snake case, pure logic modules, tests
  ship with the change, no forbidden patterns.
- **Verify per tier as you go** (AGENTS.md "Testing tiers"):
  - Tier 1: `npm run test:related -- <file>` + `npm run test:rust:related -- <module>`
  - Tier 2: `npm run test:fast` + `npm run check:clean`
  - Tier 3: Tier 2 + `npm run test:e2e:viewer` (+ `test:e2e:landing` if the landing screen changed)
  - Tier 4: full `npm run test:e2e` (both suites)

Phase gates are natural moments for a restart or a maintainer-initiated
`/compact`.

## 4. Verify vs change + archive — on the branch

Manual verify (no verify skill installed): check the code against the
change's specs + tasks; `openspec validate <change>`. Then
`openspec-archive-change`: spec deltas merge into `openspec/specs/`, the
change moves to `openspec/changes/archive/`. ADRs added/superseded + index
updated in the same commit. **Before the PR — never after merge.**

## 5. [P] — commit

Conventional Commits, ticket in the subject (`feat(viewer): …`). The hooks
run (pre-commit + commit-msg); never `--no-verify`.

## 6. [P] — push + PR

`git push -u origin <branch>` → `gh pr create` with the conventional title
(= changelog entry) and a what/why body.

## 7. CI gate

`gh pr checks <n> --watch` — "Fast tier" (required; includes the
branch-commit lint) and "PR title" (advisory, green by rule) both pass.
Red → fix forward on the branch and push again (the stale run
auto-cancels).

## 8. [P] — merge

`gh pr merge <n> --squash --delete-branch` — or the maintainer merges from
the UI and the agent picks up at step 9.

## 9. Cleanup

`git worktree remove ../PicTrain-<topic>` · `git fetch --prune` · `git
branch -D <branch>` (a squash-merge makes `-d` refuse) · confirm `main`
contains the change (`git log main --oneline -3`) · report the result.

## Planning artifacts

**The plan is an OpenSpec change.** Non-trivial work is planned as a
change under `openspec/changes/<name>/` (proposal, spec deltas, design,
tasks), created in the worktree (step 2), approved before
implementation, and archived on the branch (step 4) — the archived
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
  runbook (step 9), taking their `target/` with them.

## Trivial changes (Tier 0/1)

Comments, copy, formatting, one-liners may go straight to `main` —
but only on an **explicit maintainer instruction** ("push this
straight to main"). An agent never chooses that path on its own.
Tier 0/1 changes also skip planning and the worktree — no OpenSpec
change, no runbook. Hooks + the CI push-run are the backstop, as
workflow.md documents. A trivial change that alters behavior still
updates the affected capability spec (`openspec/specs/`) in the same
commit — AGENTS.md Conventions, "Spec drift".
