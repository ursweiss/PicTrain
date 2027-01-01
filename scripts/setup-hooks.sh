#!/usr/bin/env bash
# Enable the repository's git hooks for this clone. Run once per clone:
#
#   scripts/setup-hooks.sh
#
# Hooks live in .githooks/ (versioned with the repo) instead of .git/hooks/
# (per-clone, never versioned). See AGENTS.md "Pre-commit hygiene".
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

git config core.hooksPath .githooks
chmod +x .githooks/pre-commit .githooks/commit-msg

echo "✓ hooks enabled (core.hooksPath=.githooks)"
echo "  pre-commit: whitespace/EOF fixes, conflict markers, secret files,"
echo "              debugger/console.log/glyph blocks, version check"
echo "  commit-msg: Conventional Commits validation (commitlint — needs npm ci)"
