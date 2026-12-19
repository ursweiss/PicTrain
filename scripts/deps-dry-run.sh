#!/bin/bash
# deps-dry-run — sandboxed dependency-update preview (PT-29, D7).
#
# Creates a throwaway git worktree at the current HEAD, applies the
# ranged updates there (npm update + cargo update — exact `=`-pins are
# untouched by both), runs the test tier (test:fast + check:clean),
# prints the diff summary, and removes the worktree. The main tree is
# NEVER touched. Applying updates is a separate, instructed step
# (chore(deps) commits — see AGENTS.md "Dependency updates").
#
# Usage: npm run deps:dry-run
# Exit:  0 = dry-run complete, tests green
#        1 = tests failed under the updates, or the dry-run could not run
set -euo pipefail

repo="$(git rev-parse --show-toplevel)"
cd "$repo"

mkdir -p /tmp/opencode
scratch="$(mktemp -d /tmp/opencode/pictrain-deps-dryrun.XXXXXX)"
worktree="$scratch/repo"
branch="deps-dryrun-$(date -u +%Y%m%dT%H%M%SZ)"

# Share the main target dir so the Rust test tier reuses the warm build
# cache (only crates affected by the lock changes recompile). Cargo locks
# the target dir — never run two dry-runs (or any build) concurrently.
export CARGO_TARGET_DIR="$repo/src-tauri/target"

cleanup() {
  cd "$repo" 2>/dev/null || true
  git worktree remove --force "$worktree" 2>/dev/null || true
  git branch -D "$branch" 2>/dev/null || true
  rm -rf "$scratch"
}
trap cleanup EXIT

echo "[deps-dry-run] worktree: $worktree (branch: $branch)"
git worktree add -q -b "$branch" "$worktree" HEAD
cd "$worktree"

echo "[deps-dry-run] npm ci (worktree node_modules)…"
npm ci --silent

echo "[deps-dry-run] applying ranged updates…"
echo "--- npm update (exact-pinned deps do not move — lockfile/transitive churn only) ---"
if ! npm update 2>&1 | tail -n 8; then
  echo "[deps-dry-run] ✗ npm update failed — dry-run incomplete"
  exit 1
fi
echo "--- cargo update (lockfile, within Cargo.toml ranges; =-pins untouched) ---"
# Cargo.toml lives in src-tauri/ — run it from there. A failure here is
# fatal: a preview without the Rust side would be misleading (the first
# run of this script hit exactly that and the verdict lied).
if ! (cd src-tauri && cargo update 2>&1 | tail -n 15); then
  echo "[deps-dry-run] ✗ cargo update failed — dry-run incomplete"
  exit 1
fi

echo "[deps-dry-run] test tier: npm run test:fast…"
test_fast=0
npm run test:fast --silent || test_fast=1

echo "[deps-dry-run] test tier: npm run check:clean…"
check_clean=0
npm run check:clean --silent || check_clean=1

echo "[deps-dry-run] === diff summary (what applying would change) ==="
git diff --stat

if [ "$test_fast" -ne 0 ] || [ "$check_clean" -ne 0 ]; then
  echo "[deps-dry-run] ✗ dry-run finished with test FAILURES (see above)"
  exit 1
fi
echo "[deps-dry-run] ✓ dry-run complete — the ranged updates apply cleanly"
exit 0
