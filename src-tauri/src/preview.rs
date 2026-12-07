//! Large-image preview generation and disk cache.
//!
//! The main viewer renders a downscaled preview (long edge ≤ `PREVIEW_MAX_DIM`)
//! instead of the full-size image, so a large photo decodes at a fraction of
//! its real size. The preview is cached on disk, keyed by the source path,
//! modification time and target size, so each image is only decoded once.
//! Images whose long edge is already at or below `PREVIEW_MAX_DIM` are served
//! as-is — no preview is generated.

use std::path::{Path, PathBuf};

use crate::thumbnails::{path_hash, sweep_stale};

/// Target long-edge for preview images (pixels).
pub const PREVIEW_MAX_DIM: u32 = 2560;

/// Returns the preview cache directory inside `cache_dir`.
pub fn previews_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join("pictrain").join("previews")
}

/// Returns the cache key for `path` at `mtime_secs` and `max_dim`: a hex
/// path hash plus the mtime and the target size. Stable and unique per
/// (path, mtime, max_dim) triple.
pub fn cache_key(path: &Path, mtime_secs: u64, max_dim: u32) -> String {
    format!("{:016x}-{:010}-{:04}", path_hash(path), mtime_secs, max_dim)
}

/// Returns the cache file path for `path` at `mtime_secs` and `max_dim`.
pub fn cache_path(cache_dir: &Path, path: &Path, mtime_secs: u64, max_dim: u32) -> PathBuf {
    previews_dir(cache_dir).join(format!("{}.jpg", cache_key(path, mtime_secs, max_dim)))
}

/// Generates a JPEG preview for `source` at `out`, downscaling to fit inside
/// `PREVIEW_MAX_DIM` on the long edge (never upscaled).
fn generate_preview(source: &Path, out: &Path) -> Result<(), String> {
    let img = image::open(source)
        .map_err(|e| format!("cannot decode image {}: {e}", source.display()))?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return Err(format!("image {} has no pixels", source.display()));
    }
    let preview = img.thumbnail(PREVIEW_MAX_DIM, PREVIEW_MAX_DIM);
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create previews folder {}: {e}", parent.display()))?;
    }
    preview
        .save(out)
        .map_err(|e| format!("cannot write preview {}: {e}", out.display()))
}

/// A generated (or cached) preview plus the ORIGINAL image's natural size.
///
/// The frontend renders the preview (downscaled to `PREVIEW_MAX_DIM`) in fit
/// mode, so it cannot read the original dimensions off the loaded image —
/// the command returns them alongside the cache path.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    /// Cache path of the downscaled preview.
    pub path: PathBuf,
    /// Original image width (pixels).
    pub width: u32,
    /// Original image height (pixels).
    pub height: u32,
}

/// Ensures a preview exists for `source` and returns it with the original
/// image's dimensions.
///
/// Returns `Ok(None)` when the image is small enough to serve as-is (its
/// long edge is at or below `PREVIEW_MAX_DIM`). Generates the preview on
/// first use; the cache is keyed by (path, mtime, target size), so a replaced
/// image regenerates automatically.
pub fn ensure_preview(source: &Path, cache_dir: &Path) -> Result<Option<PreviewInfo>, String> {
    let mtime = crate::thumbnails::file_mtime_secs(source)?;
    let (w, h) = image::image_dimensions(source)
        .map_err(|e| format!("cannot read dimensions of {}: {e}", source.display()))?;
    if w == 0 || h == 0 {
        return Err(format!("image {} has no pixels", source.display()));
    }
    if w.max(h) <= PREVIEW_MAX_DIM {
        return Ok(None);
    }
    let out = cache_path(cache_dir, source, mtime, PREVIEW_MAX_DIM);
    if out.exists() {
        return Ok(Some(PreviewInfo {
            path: out,
            width: w,
            height: h,
        }));
    }
    sweep_stale(source, &previews_dir(cache_dir), &out);
    generate_preview(source, &out)?;
    Ok(Some(PreviewInfo {
        path: out,
        width: w,
        height: h,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-preview-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    /// Creates a valid PNG with the `image` crate.
    fn make_png(path: &Path, w: u32, h: u32) {
        let img = image::DynamicImage::new_rgb8(w, h);
        img.save(path).expect("PNG should be written");
    }

    #[test]
    fn previews_dir_uses_pictrain_subfolder() {
        assert_eq!(
            previews_dir(Path::new("/cache")),
            PathBuf::from("/cache/pictrain/previews")
        );
    }

    #[test]
    fn cache_key_changes_with_mtime_and_size() {
        let a = cache_key(Path::new("/tmp/a.png"), 100, PREVIEW_MAX_DIM);
        let b = cache_key(Path::new("/tmp/a.png"), 100, PREVIEW_MAX_DIM);
        let c = cache_key(Path::new("/tmp/a.png"), 101, PREVIEW_MAX_DIM);
        let d = cache_key(Path::new("/tmp/a.png"), 100, 1280);
        let e = cache_key(Path::new("/tmp/b.png"), 100, PREVIEW_MAX_DIM);
        assert_eq!(a, b);
        assert_ne!(a, c, "different mtime must change the key");
        assert_ne!(a, d, "different max_dim must change the key");
        assert_ne!(a, e, "different path must change the key");
    }

    #[test]
    fn cache_path_lives_in_previews_dir_with_jpg_extension() {
        let path = cache_path(
            Path::new("/cache"),
            Path::new("/photos/a.png"),
            100,
            PREVIEW_MAX_DIM,
        );
        assert_eq!(path.parent().unwrap(), previews_dir(Path::new("/cache")));
        assert!(path.extension().map(|e| e == "jpg").unwrap_or(false));
    }

    #[test]
    fn small_images_are_served_as_is() {
        let dir = make_temp_dir("small");
        let src = dir.join("tiny.png");
        make_png(&src, 800, 600);

        let cache_dir = dir.join("cache");
        let out = ensure_preview(&src, &cache_dir).expect("should succeed");
        assert!(out.is_none(), "small images must not generate a preview");
        assert!(!previews_dir(&cache_dir).exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn large_images_generate_and_reuse_a_preview() {
        let dir = make_temp_dir("large");
        let src = dir.join("big.png");
        make_png(&src, 3200, 2400);

        let cache_dir = dir.join("cache");
        let out = ensure_preview(&src, &cache_dir).expect("preview should generate");
        let out = out.expect("large images must produce a preview");
        assert!(out.path.exists(), "preview file should exist");
        assert!(out.path.starts_with(previews_dir(&cache_dir)));
        // The original dimensions are reported alongside the preview.
        assert_eq!(out.width, 3200);
        assert_eq!(out.height, 2400);

        // The generated preview is downscaled to fit the max dimension.
        let (w, h) = image::image_dimensions(&out.path).expect("preview should be readable");
        assert!(
            w.max(h) <= PREVIEW_MAX_DIM,
            "long edge must be <= {PREVIEW_MAX_DIM}"
        );

        // A second call returns the same preview (no regeneration).
        let out2 = ensure_preview(&src, &cache_dir).expect("preview should be cached");
        assert_eq!(out, out2.expect("cached preview"));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_preview_sweeps_stale_variants_for_the_same_path() {
        let dir = make_temp_dir("sweep");
        let src = dir.join("photo.png");
        make_png(&src, 3200, 2400);
        let cache_dir = dir.join("cache");
        let previews = previews_dir(&cache_dir);
        fs::create_dir_all(&previews).expect("previews dir");

        // Stale variant with the same path hash but an older mtime.
        let prefix = format!("{:016x}-", path_hash(&src));
        let stale = previews.join(format!("{prefix}0000000000-0001.jpg"));
        fs::write(&stale, b"stale").expect("stale file");

        let out = ensure_preview(&src, &cache_dir).expect("preview should generate");
        assert!(!stale.exists(), "stale preview should be swept");
        assert!(out.expect("preview").path.exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_preview_errors_on_missing_file() {
        let err = ensure_preview(Path::new("/definitely/missing/file.png"), Path::new("/tmp"))
            .unwrap_err();
        assert!(!err.is_empty());
    }
}
