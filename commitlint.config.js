// commitlint configuration — enforces Conventional Commits (PT-29, D1).
//
// Extends the standard @commitlint/config-conventional rules:
//   <type>(<optional scope>): <subject>    (subject ≤ 100 chars)
//   types: build, chore, ci, docs, feat, fix, perf, refactor, revert,
//          style, test
//   breaking changes: `type!:` marker or `BREAKING CHANGE:` footer
//
// Default ignores stay enabled (defaultIgnores: true): git-generated
// messages (merge commits, reverts, semver-only) are skipped — only
// authored messages are linted.
//
// Convention reference: AGENTS.md "Commit messages" + CONTRIBUTING.md.
export default {
  extends: ['@commitlint/config-conventional'],
};
