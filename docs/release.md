# PicTrain — Release process

The canonical runbook for cutting a release: versioning rules, the RC
cycle, dependency review, changelog and publish gates. Audience:
the maintainer and the agents assisting them. What gets built per OS and
the per-OS verification checklists live in
[distribution.md](distribution.md); this file is the procedure. Process
decisions: [ADR-00005](adr/00005-conventional-commits-squash-merge.md)
(commits → changelog), [ADR-00010](adr/00010-main-only-branch-tag-driven-releases.md)
(tag-driven releases, approval-gated git writes).

## Principles

- **Propose-and-approve**: every git-writing step — commit, tag,
  push, publish — happens only on an explicit, brief approval, or when
  the instruction covers it up front. An instruction may pre-authorize
  the whole runbook ("cut the release"); otherwise each approval point
  is asked. The agent never adds or changes remotes, never force-pushes,
  and deletes nothing without a dedicated approval.
- **CI protects from mistakes**: a four-file version guard fails a tag
  build before any matrix cost; a pre-commit check keeps the working
  tree's versions consistent; commitlint keeps the messages that
  generate the changelog.
- **The changelog is generated, never hand-written**: Conventional
  Commits → git-cliff → `CHANGELOG.md`, and the GitHub release body
  comes from the same `cliff.toml` — they can never diverge.

## Versioning

Strict SemVer (from 1.0.0 on):

| Change since the last tag | Bump |
|---|---|
| Fixes, docs, internal refactors, chores (no user-visible change) | **patch** (1.0.1) |
| New features, user-visible behaviour changes, dependency majors | **minor** (1.1.0) |
| Breaking changes (`BREAKING CHANGE:` footer / `!` marker) | **major** (2.0.0) |

The version step is **proposed, then approved** (runbook P1): the agent
analyzes the commits since the last tag (`git log`, with `git cliff
--bumped-version` as an advisory — it implements exactly this table)
and proposes the bump plus the RC plan. The maintainer approves.

## Release types

- **Final** (`vX.Y.Z`) — published as a normal GitHub release.
- **RC** (`vX.Y.Z-rc.N`) — **at least one RC before every final
  release**. RC releases are published as GitHub **pre-releases**
  (marked, excluded from "Latest") so they can be verified on real
  machines. RC tags fold into the final release's changelog section and
  release notes (an RC is a verification artifact, not a changelog
  entry). One platform difference: **RC windows builds use the NSIS
  bundle only** — WiX/MSI rejects non-numeric pre-release identifiers
  (a Windows packaging constraint, verified in the gate run), so
  `-rc.N` versions cannot produce a `.msi`; MSI is validated at the
  final release.

## Commit messages

Conventional Commits, enforced by the `commit-msg` hook — see
[AGENTS.md](../AGENTS.md) "Commit messages". Release commits are
`chore(release): vX.Y.Z` (skipped from the changelog — the version
headers say it); dependency updates are `chore(deps): …`.

## Dependency review (required pre-release step)

1. `npm run deps:check` — read-only report: npm/cargo outdated, exact
   pins vs latest stable, `cargo update --dry-run`. Since the advisory-scan
   addition it also scans security advisories (`cargo audit` against the committed lockfile —
   RUSTSEC, incl. malicious-code removals; `npm audit` — GHSA) and verifies
   npm registry signatures/provenance (`npm audit signatures` — invalid
   signatures are findings, missing provenance is informational). Findings
   route through P2 like any other update proposal.
2. Updates recommended? → **P2 proposal** (list + rationale + dry-run
   result) → approval → `npm run deps:dry-run` (sandboxed worktree:
   updates applied, `test:fast` + `check:clean` run, diff shown,
   discarded — the main tree is never touched).
3. Apply on approval: ranged updates in main (`cargo update`,
   `npm update`) or instructed pin bumps → test tier → `chore(deps): …`
   commits — **before** the release commit.
4. Exact pins (`=`) change only with a dedicated instruction +
   re-validation (e.g. heifer fixture + corpus tests). Nothing updates
   automatically; Dependabot stays GitHub-Actions-only.
5. Stack-upgrade revalidation — when a reviewed update touches tauri, the
   wdio stack, or GTK, re-validate the documented upgrade-sensitive
   mechanisms: (a) the hidden-window E2E override (`TAURI_CONFIG`
   `visible: false` — a visible-but-unfocused window failed on KDE),
   (b) the single-instance socket hand-off (socket naming, stale-socket
   healing, debug/release separation), (c) the E2E command-latency
   assumption (~5 s focus-hook stalls). Red → stop the release; fix or
   document first (AGENTS.md "GUI testing"; ADR-00004, ADR-00008).

## The runbook

`[P]` = approval point — the agent makes a brief proposal and waits.
*agent* steps run automatically once reached; *user* steps are
maintainer actions. A pre-authorized instruction grants the approvals
as the runbook proceeds.

| # | Step | Commands / notes | Who |
|---|---|---|---|
| 1 | Prereqs (read-only) | clean tree on `main`; `npm run check:versions`; `git log <last tag>..HEAD`; `npm run deps:check` | agent |
| 2 | **P1 — version proposal** | bump (patch/minor/major) + RC plan + rationale from the commit analysis | user approves |
| 3 | **P2 — deps proposal** (only if step 1 found updates) | the list + dry-run result | user approves or skips |
| 4 | Apply agreed dependency updates | `cargo update` / `npm update` or instructed pin bumps → `npm run test:fast` + `npm run check:clean` → `chore(deps): …` commits | agent (after P2) |
| 5 | Test gate | `npm run test:fast` + `npm run check:clean` (Tier 2 minimum; Tier 3/4 E2E when chrome/behavior changed) | agent |
| 6 | Bump + changelog | `npm run release:version -- X.Y.Z-rc.1`; `npm run release:changelog -- X.Y.Z-rc.1` | agent |
| 7 | **P3 — RC ready** | proposal: commit `chore(release): vX.Y.Z-rc.1`, tag `vX.Y.Z-rc.1`, push | user approves → agent executes |
| 8 | CI | four-file guard → build matrix → draft release (generated notes, pre-release flag for `-rc` tags) | CI |
| 9 | **P4 — publish RC** | proposal: publish the draft as a pre-release | user approves → agent publishes (or user publishes from the UI) |
| 10 | Verify the RC | manual host-OS checks — the checklists in [distribution.md](distribution.md) ("Release verification", incl. the attestation checks); findings → fix commits → back to 6 with `-rc.(N+1)` | user + agent |
| 11 | Final bump + changelog | `npm run release:version -- X.Y.Z` (strips the rc); `npm run release:changelog -- X.Y.Z` | agent |
| 12 | **P5 — final release** | proposal: commit `chore(release): vX.Y.Z`, tag `vX.Y.Z`, push | user approves → agent executes |
| 13 | Review + publish | CI draft → review body + assets (checklists) → publish proposal | user approves → agent publishes |
| 14 | Post-release sanity | the published release is downloadable; artifact version strings correct; every artifact passes `gh attestation verify <file> -R ursweiss/PicTrain` | agent (Linux) / user (other OSes) |
| 15 | Post-release disk cleanup | **final** release published → `npm run clean:target` (full `cargo clean`, regardless of size); after an **RC** → `npm run disk`, clean only if over the limit. Details: [development.md](development.md) "Disk hygiene". | agent |

## Failure paths

- **Guard fails** (tag ≠ one of the four version files): expected
  behavior — fix the versions (`npm run release:version`), commit,
  re-tag. The build matrix never runs on a guard failure (zero cost).
- **A build job fails**: fix forward, or re-run the workflow — the
  create-release job reuses the existing draft and refreshes its body
  (idempotent re-runs).
- **RC verification finds issues**: fix commits on main, next `-rc.N`.
  Never patch a published release; deleting/re-tagging needs a
  dedicated approval.
- **Published by mistake**: GitHub allows unpublishing inside a short
  grace window — act immediately, with a dedicated approval.

## Updater signing & key custody

Release builds sign their updater bundles (AppImage, deb, rpm, NSIS, MSI,
`.app.tar.gz`) with the project minisign keypair and publish a merged
`latest.json` update manifest (tauri-action, `uploadUpdaterJson`). The key
lives only in the protected **`updater-signing` GitHub environment**
(`TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets;
the environment's deployment rule allows `v*` tags only). The release flow
itself is unchanged — signing is automatic once the tag build runs; the
build log warns if the private key ever stops matching the configured
pubkey.

Custody rules:

- The private key is generated **once** (`tauri signer generate`) and backed
  up **offline** by the maintainer. Losing it means no future update can
  ever be published to existing installs — never rotate it casually.
- The key is never committed and never placed on dev machines. Local
  bundles are built unsigned: `npm run tauri -- build -- --no-sign`.
- The public key is embedded in the app (`plugins.updater.pubkey`) and is
  public by design.
- Verification cannot be disabled, and every bundle is version-bound
  (`requireSignedVersion`) — see [distribution.md](distribution.md).

## Update channels

The updater offers two release channels, selectable in Settings → Updates
(default: **Stable**):

- **Stable** — final releases only. The app checks
  `releases/latest/download/latest.json`; GitHub's "latest" excludes
  pre-releases, so RC builds never reach stable-channel installations.
- **Pre-release** — the newest published release of any kind (RCs *and*
  finals). At check time the app discovers the tag via the GitHub releases
  API (`api.github.com/repos/ursweiss/PicTrain/releases`, unauthenticated —
  one request per check, well inside the 60/h rate limit), skipping drafts
  and releases without a `latest.json` asset, then checks that release's own
  manifest (`releases/download/<tag>/latest.json`). When the newest release
  is final, the pre-release channel offers exactly what stable offers.

No feed is maintained by the project: every release already publishes a
self-contained `latest.json` (asset-ID URLs + minisign signatures), and the
channels only differ in which manifest the app reads. Consequence for the
release flow: **nothing changes** — but the pre-release channel depends on
every published release carrying its `latest.json` asset (a release without
it is skipped by discovery, falling back to the previous one with a
manifest).

Checks run through the `update_check_channel` command
(`src-tauri/src/commands/update.rs`), which overrides the plugin's endpoint
per check (`UpdaterBuilder::endpoints`) — the plugin's manifest fetch,
version comparison and minisign verification are unchanged, and the install
path is the plugin's unchanged `download_and_install`. The endpoint
configured in `tauri.conf.json` remains the stable-channel fallback. The
command validates the discovered tag strictly (`vX.Y.Z[-rc.N]`) and builds
the URL from a hardcoded repo — the frontend can never steer it elsewhere.

## Tooling reference

| What | Command / file |
|---|---|
| Version bump (all four files) | `npm run release:version -- X.Y.Z[-rc.N]` |
| Release-commit changelog | `npm run release:changelog -- X.Y.Z[-rc.N]` |
| Version consistency | `npm run check:versions` (also a pre-commit check) |
| Changelog (full regen) | `npm run changelog` |
| Changelog preview | `git cliff --unreleased` |
| Release-notes form | `git cliff --latest` |
| SemVer advisory | `git cliff --bumped-version` |
| Dependency report | `npm run deps:check` |
| Dependency dry-run | `npm run deps:dry-run` |
| Changelog config | `cliff.toml` |
| CI guard + notes generation | `.github/workflows/release.yml` (create-release job) |
| Updater signing key | `updater-signing` environment secrets (`TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`) |
| Local unsigned bundle build | `npm run tauri -- build -- --no-sign` |
