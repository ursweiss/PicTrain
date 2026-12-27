# ADR-00007 — HEIC decoding via heifer (pure Rust)

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since the HEIC support landed.*

## Context

HEIC/HEIF is the default photo format on iPhones and common in cameras —
PicTrain must open it natively on all three platforms. Options: C libraries
(libheif) via FFI or sidecar binaries, platform-native codecs, or pure Rust.
The app ships signed, attested bundles; every extra native dependency is a
packaging and audit burden per platform.

## Decision

HEIC/HEIF decoding uses **heifer**, a pure-Rust decoder: no C, no external
binaries, `forbid(unsafe_code)` upstream; the app uses it decode-only
(minimal feature set). Logic lives in pure modules (`heic.rs`,
`full_images.rs`); full-size HEIC viewing goes through an on-disk transcode
cache (decode → JPEG → atomic cache file, keyed by content + mtime,
per-folder limits via the cache policy). The decoder is exact-pinned
(ADR-00002) with fixture + real-corpus validation on every update.

## Consequences

- One cross-platform decoding story; no per-OS codec packaging, no FFI crash
  surface, clean story for signing/attestation.
- Pure-Rust dependency → auditable like the rest of the tree (cargo-audit).
- The crate is young (first published late 2026): update discipline is a
  standing obligation — conformance was validated against ffmpeg HEVC
  bitstreams and its fuzzing history before adoption, and is re-validated on
  bumps.
- Thumbnails prefer the embedded `thmb` item when present (milliseconds);
  generated fixtures lack it, so that path is covered by corpus validation +
  manual gates, not unit/E2E tests.
- Pure Rust can lag some C codecs on exotic HEIF variants — accepted; such
  cases go to `docs/known-issues.md`.

## Alternatives considered

- **libheif via FFI or sidecar binaries**: rejected — per-platform packaging
  burden, native crash surface, heavier audit/signing story.
- **Platform-native codecs (per-OS APIs)**: rejected — three divergent code
  paths to maintain, test, and document; one pure-Rust path wins.
