# Test fixtures

Small HEIC files used by the backend unit tests (PT-23). HEIC cannot be
synthesized in pure Node (the E2E fixture generator) or by the `image` crate,
and committing a few hundred bytes beats adding an encoder-CLI dependency to
CI.

Provenance: generated 2026-12-18 with the `heifer` 1.7.0 encoder
(`encode_rgba8`, quality 90) — our own content, no third-party assets:

- `fixture-64x48.heic` — 64×48 opaque RGB gradient (629 bytes).
- `fixture-alpha-48x48.heic` — 48×48, right half semi-transparent (641 bytes).

Neither file carries an embedded `thmb` thumbnail item — the unit tests
exercise the full-decode fallback path; the `thmb`-preferred path was
validated against the real iPhone corpus in Phase 0 (see the PT-23 plan,
§8.3). Tests assert dimensions/decodability, not pixel-exact content, so the
fixtures can be regenerated with any heifer-based tool if needed.
