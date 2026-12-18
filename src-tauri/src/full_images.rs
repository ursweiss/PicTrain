//! Full-size HEIC transcode cache (PT-23).
//!
//! The webview cannot render HEIC (plan §2), so full-size HEIC viewing
//! copies are transcoded here: decode → JPEG → atomic disk cache, keyed by
//! (canonical path, mtime) exactly like the thumbnail cache
//! (`thumbnails::cache_key`) but in its own folder (`<cache>/pictrain/full/`)
//! so both caches sweep independently under the per-folder cache policy.
//!
//! The mode contract mirrors `ensure_thumbnail`: disk modes return the cache
//! path (rendered through the asset protocol), neverCache returns an
//! in-memory JPEG data URI and writes nothing.
//!
//! There is deliberately no in-memory LRU here (unlike `thumb_worker`):
//! full-size copies are megabytes each, the viewer loads one image at a
//! time, and a disk hit is already cheap.

use std::path::{Path, PathBuf};

/// JPEG quality for full-size viewing copies (decision D6).
pub const TRANSCODE_QUALITY: u8 = 90;

/// Returns the full-size transcode cache directory inside `cache_dir`.
pub fn full_dir(cache_dir: &Path) -> PathBuf {
    cache_dir.join("pictrain").join("full")
}

/// Returns the cache file path for `path` at `mtime_secs` — the thumbnail
/// cache's `<hash>-<mtime>.jpg` naming in the full-cache folder, so the two
/// caches never collide and each is swept independently.
pub fn cache_path(cache_dir: &Path, path: &Path, mtime_secs: u64) -> PathBuf {
    full_dir(cache_dir).join(format!(
        "{}.jpg",
        crate::thumbnails::cache_key(path, mtime_secs)
    ))
}

/// Result of `ensure_transcoded_image` — same shape and contract as the
/// thumbnail result: a disk cache path or an in-memory data URI.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscodeResult {
    /// Absolute path of the cached viewing copy (disk modes). Omitted for data URIs.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<PathBuf>,
    /// In-memory JPEG as a data URI (neverCache mode). Omitted otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_uri: Option<String>,
}

impl TranscodeResult {
    /// Disk-mode result.
    pub fn file(path: PathBuf) -> Self {
        Self {
            path: Some(path),
            data_uri: None,
        }
    }
    /// neverCache-mode result.
    pub fn memory(data_uri: String) -> Self {
        Self {
            path: None,
            data_uri: Some(data_uri),
        }
    }
}

/// Ensures a full-size viewing copy exists for `source`: disk hit → return
/// the cache path; cold → decode (`heic::transcode_jpeg`) + atomic write.
/// `disk_write == false` (neverCache) transcodes in memory and writes
/// nothing. Callers run this off the main thread (the command does).
pub fn ensure_transcoded(
    source: &Path,
    cache_dir: Option<&Path>,
    disk_write: bool,
) -> Result<TranscodeResult, String> {
    if !disk_write {
        let bytes = crate::heic::transcode_jpeg(source, TRANSCODE_QUALITY)?;
        return Ok(TranscodeResult::memory(crate::thumbnails::data_uri(&bytes)));
    }
    let dir = cache_dir.ok_or_else(|| "no cache directory for full-size transcodes".to_string())?;
    let mtime = crate::thumbnails::file_mtime_secs(source)?;
    let out = cache_path(dir, source, mtime);
    if out.is_file() {
        // Disk hit — atomic writes (temp + rename) guarantee completeness.
        return Ok(TranscodeResult::file(out));
    }
    let bytes = crate::heic::transcode_jpeg(source, TRANSCODE_QUALITY)?;
    crate::thumbnails::write_cache_file(&bytes, &out)?;
    Ok(TranscodeResult::file(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, SystemTime};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-full-test-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    fn fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join(name)
    }

    #[test]
    fn full_dir_lives_under_pictrain_full() {
        assert_eq!(
            full_dir(Path::new("/cache")),
            PathBuf::from("/cache/pictrain/full")
        );
    }

    #[test]
    fn cache_path_uses_the_thumbnail_key_naming() {
        let src = Path::new("/photos/a.heic");
        let key = crate::thumbnails::cache_key(src, 1234);
        let path = cache_path(Path::new("/cache"), src, 1234);
        assert_eq!(
            path,
            PathBuf::from("/cache/pictrain/full").join(format!("{key}.jpg"))
        );
    }

    #[test]
    fn cold_generate_writes_the_cache_file_and_disk_hit_reuses_it() {
        let dir = make_temp_dir("full-cold");
        let cache = dir.join("cache");
        let src = fixture("fixture-64x48.heic");

        let first = ensure_transcoded(&src, Some(cache.as_path()), true).expect("cold transcode");
        let path = first.path.clone().expect("disk mode returns a path");
        assert!(path.is_file(), "the cache file must exist");
        // The cached copy is a decodable JPEG of the fixture's dimensions.
        let img = image::open(&path).expect("cache file should be a JPEG");
        assert_eq!((img.width(), img.height()), (64, 48));

        // Second call: disk hit — same path, file untouched.
        let cache_mtime = crate::thumbnails::file_mtime_secs(&path);
        let second = ensure_transcoded(&src, Some(cache.as_path()), true).expect("disk hit");
        assert_eq!(second.path, Some(path.clone()));
        assert_eq!(
            crate::thumbnails::file_mtime_secs(&path),
            cache_mtime,
            "a disk hit must not rewrite the cache file"
        );

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn replaced_source_regenerates_under_a_new_key() {
        let dir = make_temp_dir("full-mtime");
        let cache = dir.join("cache");
        let src = dir.join("photo.heic");
        fs::copy(fixture("fixture-64x48.heic"), &src).expect("copy fixture");

        let first = ensure_transcoded(&src, Some(cache.as_path()), true).expect("transcode");
        // Replace the source with a different mtime → new cache key.
        let file = fs::File::options()
            .write(true)
            .open(&src)
            .expect("open source");
        file.set_modified(SystemTime::now() + Duration::from_secs(10))
            .expect("set modified");
        let second = ensure_transcoded(&src, Some(cache.as_path()), true).expect("retranscode");

        assert_ne!(
            first.path, second.path,
            "a changed mtime must key a new cache file"
        );
        assert!(second.path.expect("path").is_file());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn never_cache_returns_a_data_uri_and_writes_nothing() {
        let dir = make_temp_dir("full-never");
        let src = fixture("fixture-64x48.heic");
        let result = ensure_transcoded(&src, None, false).expect("memory transcode");
        let uri = result.data_uri.expect("data URI");
        assert!(
            uri.starts_with("data:image/jpeg;base64,"),
            "unexpected URI: {uri}"
        );
        assert!(result.path.is_none());
        // No cache directory was passed, so nothing could have been written;
        // the temp dir stays empty.
        assert_eq!(
            fs::read_dir(&dir).expect("read dir").count(),
            0,
            "neverCache must not write anything"
        );

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn disk_mode_without_a_cache_dir_is_an_error() {
        let src = fixture("fixture-64x48.heic");
        let err = ensure_transcoded(&src, None, true).expect_err("disk mode needs a cache dir");
        assert!(
            err.contains("no cache directory"),
            "unexpected error: {err}"
        );
    }

    #[test]
    fn missing_source_is_an_error() {
        let err = ensure_transcoded(Path::new("/nonexistent/x.heic"), None, false)
            .expect_err("missing file");
        assert!(err.contains("cannot read"), "unexpected error: {err}");
    }

    #[test]
    fn transcode_result_serializes_like_the_thumbnail_result() {
        let file = serde_json::to_value(TranscodeResult::file(PathBuf::from("/c/f.jpg")))
            .expect("serialize");
        assert_eq!(file["path"], "/c/f.jpg");
        assert!(file.get("dataUri").is_none());

        let mem = serde_json::to_value(TranscodeResult::memory(
            "data:image/jpeg;base64,AA".to_string(),
        ))
        .expect("serialize");
        assert_eq!(mem["dataUri"], "data:image/jpeg;base64,AA");
        assert!(mem.get("path").is_none());
    }
}
