//! Thumbnail generation and disk cache.
//!
//! Thumbnails are generated with the `image` crate and cached on disk in the
//! app cache directory (`<cache_dir>/pictrain/thumbnails/`). Each cached file
//! is keyed by the source file's canonical path and modification time, so a
//! replaced or re-saved image regenerates its thumbnail.

use std::path::{Path, PathBuf};

/// Target height for generated thumbnails (pixels). The width scales to
/// maintain the aspect ratio; images smaller than this height are kept as-is
/// (never upscaled).
pub const THUMB_HEIGHT: u32 = 160;

/// Returns the thumbnail cache directory inside `cache_dir`.
pub fn thumbnails_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join("pictrain").join("thumbnails")
}

/// Returns the modification time of `path` in whole seconds since the Unix
/// epoch (0 when the file cannot be read).
pub fn file_mtime_secs(path: &Path) -> Result<u64, String> {
    let meta =
        std::fs::metadata(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let modified = meta
        .modified()
        .map_err(|e| format!("cannot read modified time of {}: {e}", path.display()))?;
    Ok(modified
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0))
}

/// Computes a stable 64-bit FNV-1a hash of the canonical path (falling back
/// to the raw path when canonicalization fails).
fn path_hash(path: &Path) -> u64 {
    let key = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = key.to_string_lossy().into_owned();
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in text.as_bytes() {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// Returns the cache key for `path` at `mtime_secs`: a hex path hash plus the
/// mtime. Stable, human-inspectable, and unique per (path, mtime) pair.
pub fn cache_key(path: &Path, mtime_secs: u64) -> String {
    format!("{:016x}-{:010}", path_hash(path), mtime_secs)
}

/// Returns the cache file path for `path` at `mtime_secs`.
pub fn cache_path(cache_dir: &Path, path: &Path, mtime_secs: u64) -> PathBuf {
    thumbnails_dir(cache_dir).join(format!("{}.jpg", cache_key(path, mtime_secs)))
}

/// Removes stale cached thumbnails for `source` (same path, different mtime).
/// The `keep` file is never removed. Best effort: errors are ignored.
fn sweep_stale(source: &Path, cache_dir: &Path, keep: &Path) {
    let dir = thumbnails_dir(cache_dir);
    if !dir.is_dir() {
        return;
    }
    let prefix = format!("{:016x}-", path_hash(source));
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with(&prefix) && path != keep {
            let _ = std::fs::remove_file(&path);
        }
    }
}

/// Generates a JPEG thumbnail for `source` at `out`.
fn generate_thumbnail(source: &Path, out: &Path) -> Result<(), String> {
    let img = image::open(source)
        .map_err(|e| format!("cannot decode image {}: {e}", source.display()))?;
    let (w, h) = (img.width(), img.height());
    if w == 0 || h == 0 {
        return Err(format!("image {} has no pixels", source.display()));
    }
    let thumb = if h <= THUMB_HEIGHT {
        img
    } else {
        let new_w = (u64::from(w) * u64::from(THUMB_HEIGHT) / u64::from(h)).max(1);
        let new_w = new_w.min(u64::from(u32::MAX)) as u32;
        img.thumbnail(new_w, THUMB_HEIGHT)
    };
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create thumbnails folder {}: {e}", parent.display()))?;
    }
    thumb
        .save(out)
        .map_err(|e| format!("cannot write thumbnail {}: {e}", out.display()))
}

/// Ensures a thumbnail exists for `source` and returns its cache path.
///
/// Generates the thumbnail when it is missing (or stale for a replaced
/// source image). Returns the absolute cache path.
pub fn ensure_thumbnail(source: &Path, cache_dir: &Path) -> Result<PathBuf, String> {
    let mtime = file_mtime_secs(source)?;
    let out = cache_path(cache_dir, source, mtime);
    if out.exists() {
        return Ok(out);
    }
    sweep_stale(source, cache_dir, &out);
    generate_thumbnail(source, &out)?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-thumb-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    /// Creates a small valid PNG with the `image` crate.
    fn make_png(path: &Path, w: u32, h: u32) {
        let img = image::DynamicImage::new_rgb8(w, h);
        img.save(path).expect("PNG should be written");
    }

    #[test]
    fn cache_key_changes_with_path_and_mtime() {
        let a = cache_key(Path::new("/tmp/a.png"), 100);
        let b = cache_key(Path::new("/tmp/a.png"), 100);
        let c = cache_key(Path::new("/tmp/a.png"), 101);
        let d = cache_key(Path::new("/tmp/b.png"), 100);
        assert_eq!(a, b);
        assert_ne!(a, c, "different mtime must change the key");
        assert_ne!(a, d, "different path must change the key");
    }

    #[test]
    fn cache_path_lives_in_thumbnails_dir_with_jpg_extension() {
        let cache_dir = PathBuf::from("/cache");
        let path = cache_path(&cache_dir, Path::new("/photos/a.png"), 100);
        assert_eq!(path.parent().unwrap(), thumbnails_dir(&cache_dir));
        assert!(path.extension().map(|e| e == "jpg").unwrap_or(false));
    }

    #[test]
    fn thumbnails_dir_uses_pictrain_subfolder() {
        let dir = thumbnails_dir(Path::new("/cache"));
        assert_eq!(dir, PathBuf::from("/cache/pictrain/thumbnails"));
    }

    #[test]
    fn file_mtime_secs_reads_the_file_time() {
        let dir = make_temp_dir("mtime");
        let file = dir.join("a.png");
        make_png(&file, 4, 4);
        let mtime = file_mtime_secs(&file).expect("mtime should be read");
        assert!(mtime > 0, "mtime should be in the past but positive");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn file_mtime_secs_errors_on_missing_file() {
        let err = file_mtime_secs(Path::new("/definitely/missing/file.png")).unwrap_err();
        assert!(!err.is_empty());
    }

    #[test]
    fn ensure_thumbnail_generates_and_reuses_a_cache_file() {
        let dir = make_temp_dir("ensure");
        let src = dir.join("big.png");
        make_png(&src, 400, 200);

        let cache_dir = dir.join("cache");
        let out = ensure_thumbnail(&src, &cache_dir).expect("thumbnail should generate");
        assert!(out.exists(), "cache file should exist");
        assert!(out.starts_with(thumbnails_dir(&cache_dir)));

        // A second call returns the same path (no regeneration).
        let out2 = ensure_thumbnail(&src, &cache_dir).expect("thumbnail should be cached");
        assert_eq!(out, out2);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_thumbnail_sweeps_stale_variants_for_the_same_path() {
        let dir = make_temp_dir("sweep");
        let src = dir.join("photo.png");
        make_png(&src, 400, 200);
        let cache_dir = dir.join("cache");
        let thumbs = thumbnails_dir(&cache_dir);
        fs::create_dir_all(&thumbs).expect("thumbnails dir");

        // Stale variant with the same path hash but an older mtime.
        let prefix = format!("{:016x}-", path_hash(&src));
        let stale = thumbs.join(format!("{prefix}0000000000.jpg"));
        fs::write(&stale, b"stale").expect("stale file");

        let out = ensure_thumbnail(&src, &cache_dir).expect("thumbnail should generate");
        assert!(!stale.exists(), "stale thumbnail should be swept");
        assert!(out.exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_thumbnail_keeps_small_images_as_is() {
        let dir = make_temp_dir("small");
        let src = dir.join("tiny.png");
        make_png(&src, 32, 24);

        let cache_dir = dir.join("cache");
        let out = ensure_thumbnail(&src, &cache_dir).expect("thumbnail should generate");
        assert!(out.exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn ensure_thumbnail_errors_on_unsupported_source() {
        let dir = make_temp_dir("bad");
        let src = dir.join("notes.txt");
        fs::write(&src, b"not an image").expect("file");

        let err = ensure_thumbnail(&src, &dir.join("cache")).unwrap_err();
        assert!(!err.is_empty());

        fs::remove_dir_all(&dir).ok();
    }
}
