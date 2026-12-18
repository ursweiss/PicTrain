//! HEIC/HEIF support (PT-23): decoder init, format detection and decode
//! helpers.
//!
//! Decoding runs on the pure-Rust `heifer` crate (MIT OR Apache-2.0, no C
//! dependencies — see `plans/20261218T132352Z_PLAN.md` for the decision
//! record). heifer applies the file's geometric transforms (`irot`/`imir`/
//! `clap`) during decode, so decoded pixels are already upright and EXIF
//! orientation needs no app-side handling (Phase-0 finding, plan §8). The
//! transcode drops EXIF entirely (D4) — the JPEG viewing copy carries no
//! metadata, GPS included.
//!
//! Two decode paths live here:
//!
//! - [`thumbnail_source`]: prefers the file's embedded `thmb` item (Apple
//!   writes ~320×240 previews; Phase 0 measured them 10–30× faster than a
//!   full decode) and falls back to the full primary image when absent.
//! - [`transcode_jpeg`]: full-size 8-bit sRGB decode (ICC/nclx converted —
//!   D5) encoded as JPEG at the given quality (D6).
//!
//! [`init`] registers heifer's `image`-crate decoding hooks as a safety net
//! (any `image::open` on a HEIC file works even if a caller forgets to
//! branch); the app's own HEIC decoding goes through the helpers above so
//! the pixel guardrails are explicit.

use std::path::Path;
use std::sync::Once;

/// HEIF-family extensions (decision D1), matched case-insensitively.
const HEIC_FAMILY_EXTENSIONS: [&str; 3] = ["heic", "heif", "hif"];

/// Pixel guardrail: refuse to decode anything larger than this (200-MP-class
/// cameras fit; hostile/mis-sized files are rejected before allocating —
/// Phase 0 item 5). heifer's own default is 2^28; we set an explicit cap.
const MAX_DECODE_PIXELS: u64 = 250_000_000;

static HOOKS: Once = Once::new();

/// Registers the heifer decoding hooks with the `image` crate — idempotent.
/// Called once at startup (`lib.rs::run`); unit tests call it too. The
/// registration result is not actionable in-process (we are the only
/// registrant), so it is ignored.
pub fn init() {
    HOOKS.call_once(|| {
        heifer::image_crate::register_image_decoder_hooks();
    });
}

/// Returns `true` when `path` carries a HEIF-family extension (`.heic`,
/// `.heif`, `.hif` — case-insensitive). The `image` crate's extension map
/// does not know these formats, so detection is extension-based here; the
/// decode itself goes through heifer (see [`thumbnail_source`] /
/// [`transcode_jpeg`] and the registered hooks).
pub fn is_heic_family(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            HEIC_FAMILY_EXTENSIONS
                .iter()
                .any(|known| known.eq_ignore_ascii_case(ext))
        })
}

/// Decode options shared by both paths: the pixel guardrail only. Threads
/// stay at heifer's default (all cores) — the full-size transcode is the
/// latency-sensitive path and runs one image at a time (`spawn_blocking`),
/// while thumbnail fallbacks are rare and bounded by the worker pool.
fn decode_options() -> heifer::Options {
    heifer::Options::new().with_max_pixels(MAX_DECODE_PIXELS)
}

/// Converts a decoded 8-bit RGBA image into a `DynamicImage` for the existing
/// resize/encode pipeline.
fn dynamic_from_rgba8(img: heifer::Image<u8>) -> Result<image::DynamicImage, String> {
    image::RgbaImage::from_raw(img.width, img.height, img.data)
        .map(image::DynamicImage::ImageRgba8)
        .ok_or_else(|| "decoded image data does not match its dimensions".to_string())
}

/// Reads and decodes the thumbnail-strip source for a HEIC file: the
/// embedded `thmb` item when present (Phase 0: on every corpus file, ~3 ms),
/// else the full primary image. The caller applies the existing thumbnail
/// rules (resize to `THUMB_HEIGHT`, never upscale).
///
/// Phase 2 (PT-23) wires this into `thumbnails::generate_thumbnail` together
/// with HEIC detection; the dead-code allow mirrors the `slideshow` module
/// pattern until then.
#[cfg_attr(not(test), allow(dead_code))]
pub fn thumbnail_source(source: &Path) -> Result<image::DynamicImage, String> {
    let bytes =
        std::fs::read(source).map_err(|e| format!("cannot read {}: {e}", source.display()))?;
    let options = decode_options();
    if let Some(thumb) = heifer::decode_thumbnail_srgb_rgba8(&bytes, &options)
        .map_err(|e| format!("cannot decode HEIC {}: {e}", source.display()))?
    {
        return dynamic_from_rgba8(thumb);
    }
    let full = heifer::decode_srgb_rgba8(&bytes, &options)
        .map_err(|e| format!("cannot decode HEIC {}: {e}", source.display()))?;
    dynamic_from_rgba8(full)
}

/// Decodes a HEIC file to 8-bit sRGB and encodes JPEG — the full-size
/// viewing copy (decisions D5 + D6). `quality` is the JPEG quality (0–100).
/// Transforms are applied by heifer; EXIF/ICC are dropped (D4).
pub fn transcode_jpeg(source: &Path, quality: u8) -> Result<Vec<u8>, String> {
    let bytes =
        std::fs::read(source).map_err(|e| format!("cannot read {}: {e}", source.display()))?;
    let img = heifer::decode_srgb_rgba8(&bytes, &decode_options())
        .map_err(|e| format!("cannot decode HEIC {}: {e}", source.display()))?;
    let dynamic = dynamic_from_rgba8(img)?;
    let mut out: Vec<u8> = Vec::new();
    {
        let writer: &mut dyn std::io::Write = &mut out;
        let encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(writer, quality);
        dynamic
            .write_with_encoder(encoder)
            .map_err(|e| format!("cannot encode JPEG {}: {e}", source.display()))?;
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join(name)
    }

    #[test]
    fn init_is_idempotent() {
        init();
        init(); // must not panic or double-register
    }

    #[test]
    fn heic_family_extensions_are_detected_case_insensitively() {
        for name in ["a.heic", "a.HEIC", "a.Heif", "a.heif", "a.hif", "a.HIF"] {
            assert!(
                is_heic_family(Path::new(name)),
                "{name} should be HEIC-family"
            );
        }
        for name in ["a.jpg", "a.png", "a.txt", "a.heics", "a", "heic"] {
            assert!(
                !is_heic_family(Path::new(name)),
                "{name} should not be HEIC-family"
            );
        }
    }

    #[test]
    fn thumbnail_source_decodes_the_fixture_without_an_embedded_thumb() {
        // The generated fixtures carry no `thmb` item, so this exercises the
        // full-decode fallback. The `thmb`-preferred path was validated on
        // the real iPhone corpus in Phase 0 (plan §8.3).
        let img = thumbnail_source(&fixture("fixture-64x48.heic")).expect("decode should succeed");
        assert_eq!((img.width(), img.height()), (64, 48));
    }

    #[test]
    fn thumbnail_source_keeps_the_alpha_of_the_alpha_fixture() {
        let img =
            thumbnail_source(&fixture("fixture-alpha-48x48.heic")).expect("decode should succeed");
        assert_eq!((img.width(), img.height()), (48, 48));
        assert!(
            img.has_alpha(),
            "the alpha fixture must decode with its alpha channel"
        );
    }

    #[test]
    fn transcode_jpeg_produces_a_decodable_jpeg() {
        let bytes = transcode_jpeg(&fixture("fixture-64x48.heic"), 90).expect("transcode");
        let img = image::load_from_memory(&bytes).expect("output should be a JPEG");
        assert_eq!((img.width(), img.height()), (64, 48));
    }

    #[test]
    fn transcode_jpeg_drops_alpha_like_any_jpeg() {
        let bytes = transcode_jpeg(&fixture("fixture-alpha-48x48.heic"), 90).expect("transcode");
        let img = image::load_from_memory(&bytes).expect("output should be a JPEG");
        assert_eq!((img.width(), img.height()), (48, 48));
        assert!(!img.has_alpha(), "JPEG output carries no alpha");
    }

    #[test]
    fn transcode_jpeg_refuses_non_heic_input() {
        // A real PNG from the repo — heifer must reject it with an error,
        // never panic.
        let png = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("icons/icon.png");
        let err = transcode_jpeg(&png, 90).expect_err("a PNG is not a HEIC file");
        assert!(
            err.contains("cannot decode HEIC"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn thumbnail_source_reports_a_missing_file() {
        let err = thumbnail_source(Path::new("/nonexistent/photo.heic")).expect_err("missing file");
        assert!(err.contains("cannot read"), "unexpected error: {err}");
    }
}
