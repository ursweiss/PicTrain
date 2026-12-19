# Contributing to PicTrain

Thanks for your interest in improving PicTrain!

## Licensing of contributions

PicTrain is released under the **Apache License, Version 2.0** (see
[LICENSE](LICENSE)). Unless you explicitly state otherwise, any
contribution you intentionally submit for inclusion in the project —
patches, pull requests, code in issues, etc. — is provided by you under
the terms and conditions of the Apache License, Version 2.0, without any
additional terms or conditions (section 5, "Submission of Contributions",
of the license).

## Ground rules

- Follow the project's conventions and quality gates — see
  [AGENTS.md](AGENTS.md) (architecture, naming, testing tiers).
- Every code change ships with tests. Run the appropriate tier before
  opening a pull request (`npm run test:related` for small changes,
  `npm run test:fast` for feature-level ones).
- No new JS frameworks, TypeScript or Tauri plugins without discussing it
  in an issue first.

## Commit messages

PicTrain uses [Conventional Commits](https://www.conventionalcommits.org/),
enforced by a git hook (`commitlint`) — a commit whose message doesn't
match is rejected:

```
feat(viewer): add hold-last-frame swaps (PT-26)
└┬──┘ └──┬──┘ └────────────┬───────────────────┘
type   scope         subject (≤ 100 chars)
```

- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
  `build`, `ci`, `chore`, `revert`. The scope (module name) is optional.
- Use the message body for the what & why; breaking changes need a
  `BREAKING CHANGE:` footer.
- These messages generate the changelog and the release notes — keep
  them meaningful, one commit = one change.

## Branches & pull requests

- Branch off `main` and keep it short-lived — one feature or fix per
  branch, ideally merged within a day.
- **The PR title becomes the changelog entry** (squash-merge): it
  must be a valid Conventional Commit header, e.g.
  `feat(viewer): add hold-last-frame swaps`. CI lints the title —
  and every commit on the branch — pre-merge.
- Run the appropriate test tier before opening a PR (see
  [AGENTS.md](AGENTS.md) "Testing tiers"). CI runs the fast tier
  (`test:fast` + clippy + formatting + version consistency) on every
  PR — it must be green.
- PRs are squash-merged ("one feature, one commit"); the branch is
  deleted automatically after merging.

## Issues and feature requests

Open a GitHub issue with what you expected, what happened, and steps to
reproduce. Screenshots, log output and your platform (OS, desktop
environment) are all welcome.
