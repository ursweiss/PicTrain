# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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

### Other

- Untrack Tauri-generated capability schemas (gen/schemas)
