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

## Issues and feature requests

Open a GitHub issue with what you expected, what happened, and steps to
reproduce. Screenshots, log output and your platform (OS, desktop
environment) are all welcome.
