# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0-rc.6] - 2026-12-22

### Added

- **shortcuts**: Make modifier keys OS-aware — distinct Cmd/Ctrl on macOS (PT-38) (#7)
- **linux**: Set the Wayland app id + single-instance hand-off (PT-51) (#12)
- **updater**: Release channels — Stable / Pre-release (PT-54) (#17)
- **appimage**: Rename non-canonical AppImage to canonical name on startup (PT-55) (#18)

### Fixed

- **locale**: Format update-check dates in the OS region format (PT-40)
- **settings**: FormatLastCheck degrades when the locale tag is unusable (PT-35)
- **viewer**: Hide the mouse pointer when the app opens with the chrome already hidden (PT-48) (#9)
- **window**: Force full-frame repaints on Linux — transparent window could open invisible (PT-49) (#10)
- **thumbnails**: Sniff image format from content, not file extension (PT-50) (#11)
- **linux**: Drop the dead GTK app-id flag, document the Wayland icon limitation (PT-52) (#13)
- **shortcuts**: Record and match letters by produced character, any script (PT-53) (#14)

### Dependencies

- **deps**: Tauri 2.13.1 pin + lockfile/npm updates (v1.0.0 release prep)

### Documentation

- Agent development runbook — worktree-first PR flow (PT-43)
- Plan-first rule — plans written on main before the worktree (PT-43)
- Worktree reads the plan from the main checkout (PT-43)
- **style**: Add UI style guide and consolidate design tokens (PT-39) (#5)

### Chores

- **settings**: Match in-pane action buttons to the control style (PT-41)
- **thumb_worker**: Replace flaky timing ratio with in-flight peak assertion (#6)
- **release**: Attest macOS bundles and pacman source files (PT-35) (#8)
- **settings**: Embed the rc.2 settings in the macOS matrix (PT-35)
- Drop unused staticlib/cdylib crate types (~1.5G less per build) (#15)
- Add disk-hygiene tooling (target size check + cleanup command) (#16)

## [0.2.0] - 2026-12-20

### Added

- **settings**: Add About tab with project links and opener plugin (PT-22)
- **slideshow**: Prevent sleep/lock/screensaver while playing (PT-33)
- **settings**: Regroup tabs — add Viewer tab, refine copy and grouping (PT-31)
- **deps**: Advisory + registry-signature scans in deps:check (PT-36)
- **updater**: In-app update support — plugins, config, detection (PT-5)
- **updater**: Update-check settings + update service (PT-5)
- **updater**: Update UI — Updates tab, banner, badge and service wiring (PT-5)

### Fixed

- **release**: Relabel rc release bodies and use the NSIS bundle for RC windows builds (PT-29)
- **release**: Correct the rc body relabel pattern (bash glob quirk) (PT-29)

### Dependencies

- **deps**: Lockfile-only cargo update — serde_json advisory fixes (RUSTSEC-2026-0649/0650/0659)

### Documentation

- **workflow**: Document the branch/merge/CI workflow (PT-30)
- Record the PT-16 code-signing decision (unsigned builds)
- Document Sigstore artifact provenance (PT-16)
- Document PT-36 supply-chain detection (advisories, alerts, SBOMs)
- Document the updater — settings tab, key custody, distribution status (PT-5)

### Chores

- **ci**: Enforce conventional commits with a commit-msg hook (PT-29)
- **release**: Add git-cliff changelog infrastructure (PT-29)
- **release**: Add version tooling and extend the CI version guard (PT-29)
- **deps**: Add dependency review report and sandboxed dry-run tooling (PT-29)
- **release**: Automate release notes, RC prerelease flags and the release runbook (PT-29)
- Add ci.yml — fast-tier verification on push/PR (PT-30)
- Add pr-title.yml — lint the PR title pre-merge (PT-30)
- **release**: Add Sigstore build-provenance attestations (PT-16)
- **release**: Attach CycloneDX SBOMs as attested release assets (PT-36)
- **release**: Wire updater signing + manifest generation (PT-5)
- **updater**: Copy button — borderless ghost, corner-aligned, 2px optical offset (PT-5)

### Other

- Untrack Tauri-generated capability schemas (gen/schemas)
