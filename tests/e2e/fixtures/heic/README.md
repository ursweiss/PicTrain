# E2E HEIC fixtures

Committed HEIC binaries for the viewer E2E spec (PT-23). Pure Node cannot
synthesize HEIC (the PNG fixtures are generated at test time by
`generate.mjs`), and an encoder CLI in CI would be a new dependency for a few
hundred bytes — so these tiny files are committed and copied into
`.fixtures/photos/` by `generate.mjs` on every run (which wipes that folder).

- `photo4.heic` — 64×48 opaque RGB gradient, 629 bytes. Generated
  2026-12-18 with the `heifer` 1.7.0 encoder (`encode_rgba8`, quality 90) —
  our own content, byte-identical to `src-tauri/fixtures/fixture-64x48.heic`
  but renamed so the natural sort places it **last** (`photo4` > `photo3.png`).

The spec asserts decodability and rendering — not pixel-exact content.
