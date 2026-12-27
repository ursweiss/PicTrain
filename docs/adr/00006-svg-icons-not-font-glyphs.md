# ADR-00006 — SVG icons, never font glyphs

**Status**: Accepted

*Recorded retrospectively (2026-12-27); the decision has been in effect since the icon migration (PT-39).*

## Context

The UI originally rendered icons as font glyphs (play/pause/gear/arrows/…).
Glyph rendering varies across platforms, fonts, and font versions; an icon
that shows on one machine is a box or a different shape on another. Tests
also had nothing stable to assert on — only codepoints, which say nothing
about what the user sees.

## Decision

Every UI icon is an **SVG file** in `src/assets/icons/*.svg`, registered in
`src/icons.js` (`ICONS` / `icon(name)`) and carrying a stable
`data-icon="<name>"` marker. Tests and consumers assert on the marker, never
on glyph codepoints. Icons are never rendered as font glyphs — the
pre-commit hook blocks the migrated glyph set. Plain text stays plain text;
only icons are SVGs. Full convention (file format, size slots, brand/art
exceptions): `docs/style-guide.md`.

## Consequences

- Identical rendering on Linux, macOS, and Windows; one source of truth per
  icon.
- Tests assert `data-icon` markers — stable across refactors and platform
  font differences.
- Adding an icon = one new SVG file + registration; the pre-commit hook is
  the mechanical guard against regressions to glyphs.

## Alternatives considered

- **Icon font**: rejected — platform/font-dependent rendering, no stable
  assertion target, an extra asset to ship and license.
- **Inline SVG strings in JS modules**: rejected — not a single auditable
  source; `?raw` imports from individual files give both file-based assets
  and JS access.
