# heic

## Purpose

HEIC/HEIF support: family detection, pure-Rust decoding (heifer — see
ADR-00007), the two decode paths (thumbnail source, full-size transcode),
pixel guardrails, and the full-size transcode cache. The webview cannot
render HEIC, so full-size viewing goes through transcoded JPEG copies.

## Requirements

### Requirement: HEIC family detection

The HEIC family SHALL be detected by extension — `.heic`, `.heif`, `.hif`,
matched case-insensitively (the `image` crate has no HEIF codec, so
detection is extension-based). HEIC sequences (`.heics`) are NOT part of the
family.

#### Scenario: Case-insensitive family match

- **WHEN** files named a.heic, a.HEIC, a.Heif and a.hif are evaluated
- **THEN** all four are HEIC-family; a.heics, a.jpg and extension-less files are not

### Requirement: Decoder registration

The pure-Rust decoder's image-crate hooks SHALL be registered once at
startup (idempotent), so any generic image open on a HEIC file works even
if a caller forgets to branch. The app's own HEIC decoding goes through the
explicit helpers so the pixel guardrails are always applied.

#### Scenario: Registration is idempotent

- **WHEN** decoder registration runs more than once
- **THEN** it does not panic or double-register

### Requirement: Thumbnail decode path

HEIC thumbnail sources SHALL prefer the file's embedded `thmb` preview item
(markedly faster than a full decode) and fall back to the full primary image
when absent. The caller applies the standard thumbnail rules (target height,
never upscale). Decoded pixels keep their alpha channel; the JPEG thumbnail
output drops alpha like any JPEG.

#### Scenario: Embedded preview preferred

- **WHEN** a HEIC file with an embedded `thmb` item is thumbnailed
- **THEN** the preview is decoded (milliseconds), not the full image

#### Scenario: Full-decode fallback

- **WHEN** a HEIC file without an embedded preview is thumbnailed
- **THEN** the full primary image is decoded and the thumbnail rules apply

### Requirement: Full-size transcode

Full-size HEIC viewing copies SHALL be produced by decoding to 8-bit sRGB
(ICC/nclx color converted) and encoding JPEG at quality 90. Geometric
transforms (`irot`/`imir`/`clap`) SHALL be applied during decode — decoded
pixels are upright, so the app needs no EXIF-orientation handling. All EXIF
and other metadata SHALL be dropped from the viewing copy (privacy: no GPS
carried over).

#### Scenario: Upright without app-side orientation handling

- **WHEN** a HEIC file with a rotation transform is transcoded
- **THEN** the JPEG viewing copy shows the image upright (the transform was applied at decode)

#### Scenario: Metadata dropped

- **WHEN** a HEIC file with GPS EXIF data is transcoded
- **THEN** the viewing copy carries no metadata

### Requirement: Pixel guardrail

Decoding SHALL refuse images larger than 250 megapixels — hostile or
mis-sized files are rejected before allocation, with an error (never a panic
or an out-of-memory allocation).

#### Scenario: Oversized image refused

- **WHEN** a HEIC file declares dimensions above the pixel guardrail
- **THEN** decoding errors before allocating the pixel buffer

### Requirement: Full-size transcode cache

Full-size viewing copies SHALL be cached in their own folder
(`<cache>/pictrain/full/`), keyed by (canonical path hash, modification
time) exactly like the thumbnail cache but swept independently under the
per-folder cache policy. Writes SHALL be atomic (temp + rename); a disk hit
returns the cached path without rewriting; a replaced source regenerates
under a new key.

#### Scenario: Disk hit does not rewrite

- **WHEN** a viewing copy already exists for the current (path, mtime) key
- **THEN** its path is returned and the file is untouched

#### Scenario: Replaced source regenerates

- **WHEN** the HEIC source is overwritten (new modification time)
- **THEN** a new cache key is used and the copy regenerates

### Requirement: neverCache viewing copies

In neverCache mode the full-size transcode SHALL happen in memory and be
returned as a data URI — nothing touches disk.

#### Scenario: neverCache writes nothing

- **WHEN** a full-size HEIC is viewed in neverCache mode
- **THEN** the JPEG is returned as an in-memory data URI and no cache file is written

### Requirement: Error behavior

Non-HEIC input (e.g. a PNG fed to the HEIC decoder) SHALL be rejected with a
descriptive error — never a panic. A missing or unreadable file SHALL
produce a descriptive error.

#### Scenario: Wrong format rejected safely

- **WHEN** a PNG file is passed to the HEIC transcode path
- **THEN** an error is returned and the process keeps running
