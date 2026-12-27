# ADR-00002 — Exact-pin dependency policy

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since project start.*

## Context

PicTrain is a binary app shipping signed, attested release bundles on three
platforms. Supply-chain stability and reproducibility matter more than being
current: a surprise minor update between releases can change behavior or
introduce vulnerabilities. Version ranges (the cargo/npm default ergonomics)
allow different resolves on different machines or at different times —
unacceptable for a shipped binary. This ADR intentionally names **no
versions**; current pins live in `src-tauri/Cargo.toml`,
`src-tauri/Cargo.lock`, `package.json`, and `package-lock.json`.

## Decision

- Every production dependency is exact-pinned (cargo `=`, npm exact strings);
  both lockfiles are committed — this is a binary app, Cargo.lock is never
  ignored.
- Dev-only tools (tauri-cli, cargo-llvm-cov, git-cliff, cargo-audit) are
  installed pinned and `--locked`; none is needed to build or run the app.
- Dependency updates happen **only on explicit instruction**, as
  `chore(deps): …` commits. Exact pins change only with a dedicated
  instruction plus re-validation (e.g. HEIC fixture + real-corpus tests for
  the decoder, ADR-00007).
- Review is continuous but read-only: `npm run deps:check` (outdated reports,
  cargo-audit / npm-audit advisory scans, npm signature verification) and
  `npm run deps:dry-run` (sandboxed update preview in a throwaway worktree).
- Dependabot stays GitHub-Actions-only (SHA-pin updates); Dependabot
  *alerts* are enabled for notification; security-fix auto-PRs stay off.
- Dependency review is a required step of the release runbook
  (`docs/release.md`).

Policy in one line: **reporting is automatic, the change never is.**

## Consequences

- Builds are reproducible; the dependency set is fully explicit and
  auditable.
- Every update is deliberate, tested, and changelogged.
- Cost: manual update passes; newer versions wait for instruction. Accepted —
  advisory scans make waiting a visible, informed choice.

## Alternatives considered

- **Version ranges + committed lockfiles**: rejected — npm ranges still allow
  drift on fresh installs or `npm update`; exact pins make every resolve
  deterministic by construction.
- **Automated update PRs (Dependabot cargo/npm)**: rejected — conflicts with
  the no-automatic-updates policy; alerts notify, humans decide.
- **No committed Cargo.lock** (library-app habit): rejected — a binary app
  must pin its whole tree.
