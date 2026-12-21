//! Thumbnail generation and disk cache.
//!
//! Thumbnails are generated with the `image` crate and cached on disk in the
//! app cache directory (`<cache_dir>/pictrain/thumbnails/`). Each cached file
//! is keyed by the source file's canonical path and modification time, so a
//! replaced or re-saved image regenerates its thumbnail. Disk writes are done
//! atomically (temp file + rename) — a crash never leaves a corrupt cache.
//!
//! The generation itself is deliberately serial: all heavy work goes through
//! the single worker in `thumb_worker` — this module only holds pure,
//! unit-tested pieces (cache paths, decode + resize + encode, atomic write).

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
pub(crate) fn path_hash(path: &Path) -> u64 {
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

/// Encodes a thumbnail to JPEG bytes in memory (no disk write), matching what
/// `write_cache_file` writes — quality 75 via the crate's default encoder.
fn encode_jpeg(img: &image::DynamicImage) -> Result<Vec<u8>, String> {
    let mut bytes: Vec<u8> = Vec::new();
    {
        let writer: &mut dyn std::io::Write = &mut bytes;
        let encoder = image::codecs::jpeg::JpegEncoder::new(writer);
        img.write_with_encoder(encoder)
            .map_err(|e| format!("cannot encode thumbnail: {e}"))?;
    }
    Ok(bytes)
}

/// Decodes `source` with the format determined by the file's content, not its
/// extension (PT-50).
///
/// `image::open` dispatches purely on the extension, so a file saved with a
/// mismatched extension — real-world case: WebP bytes in a `.jpeg`, from sites
/// that serve WebP at `.jpeg` URLs — goes to the wrong decoder and fails, even
/// though the payload is perfectly valid (the webview renders such files fine,
/// so only thumbnails were missing). `with_guessed_format` reads up to 16 magic
/// bytes and prefers a known format over the extension; when the magic matches
/// nothing it keeps the extension-derived format, so genuinely corrupt files
/// still fail to decode exactly as before.
fn decode_source(source: &Path) -> Result<image::DynamicImage, String> {
    image::ImageReader::open(source)
        .and_then(|reader| reader.with_guessed_format())
        .map_err(image::ImageError::from)
        .and_then(|reader| reader.decode())
        .map_err(|e| format!("cannot decode image {}: {e}", source.display()))
}

/// Decodes `source` and scales it to the target thumbnail size (never upscaled),
/// returning JPEG bytes. Shared by both disk and in-memory generation paths so
/// both apply identical rules. Pure: no I/O beyond the source read.
pub fn generate_thumbnail(source: &Path) -> Result<Vec<u8>, String> {
    // HEIC family (PT-23): decode through heifer (embedded-`thmb` preference,
    // full-decode fallback — `heic::thumbnail_source`); everything else keeps
    // the `image`-crate path, decoded by content (PT-50 — see `decode_source`).
    let img = if crate::heic::is_heic_family(source) {
        crate::heic::thumbnail_source(source)?
    } else {
        decode_source(source)?
    };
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
    encode_jpeg(&thumb)
}

/// Writes `bytes` to `out` atomically — a temp file in the same folder, then
/// rename (same filesystem, so the swap is atomic). A crash mid-write leaves
/// only a stray temp file, never a corrupt cache entry. The parent folder is
/// created if needed. On error the temp file is removed best-effort and nothing
/// partial is left behind at `out`.
pub fn write_cache_file(bytes: &[u8], out: &Path) -> Result<(), String> {
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create thumbnails folder {}: {e}", parent.display()))?;
    }
    let tmp = out.with_extension(format!("tmp-{}-{}", std::process::id(), nanos_now()));
    if let Err(e) = std::fs::write(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("cannot write thumbnail {}: {e}", out.display()));
    }
    if let Err(e) = std::fs::rename(&tmp, out) {
        let _ = std::fs::remove_file(&tmp);
        return Err(format!("cannot write thumbnail {}: {e}", out.display()));
    }
    Ok(())
}

/// Nanosecond timestamp for the temp-file name (collision avoidance only).
fn nanos_now() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

/// Result of the `ensure_thumbnail` command — either a disk cache path (disk modes)
/// or an in-memory JPEG data URI (neverCache mode, memory hits and the LRU).
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailResult {
    /// Absolute path of the cached thumbnail (disk modes). Omitted when `data_uri` is set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<PathBuf>,
    /// In-memory JPEG thumbnail as a data URI (neverCache mode). Omitted otherwise.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data_uri: Option<String>,
}

impl ThumbnailResult {
    /// Disk-mode result.
    pub fn file(path: PathBuf) -> Self {
        Self {
            path: Some(path),
            data_uri: None,
        }
    }
    /// neverCache/memory-mode result.
    pub fn memory(data_uri: String) -> Self {
        Self {
            path: None,
            data_uri: Some(data_uri),
        }
    }
}

/// Minimal RFC 4648 base64 encoder (kept local to avoid a new dependency).
/// Tested with known vectors; not suitable for anything security-critical.
pub(crate) fn base64_encode(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = chunk.get(1).map_or(0, |b| u32::from(*b));
        let b2 = chunk.get(2).map_or(0, |b| u32::from(*b));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(ALPHABET[(n >> 18) as usize & 0x3F] as char);
        out.push(ALPHABET[(n >> 12) as usize & 0x3F] as char);
        if chunk.len() > 1 {
            out.push(ALPHABET[(n >> 6) as usize & 0x3F] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(ALPHABET[n as usize & 0x3F] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Returns `data:image/jpeg;base64,<payload>` for the given JPEG bytes.
pub(crate) fn data_uri(bytes: &[u8]) -> String {
    format!("data:image/jpeg;base64,{}", base64_encode(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-thumb-test-{tag}-{}-{}",
            std::process::id(),
            nanos_now()
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    /// HEIC fixtures live in `src-tauri/fixtures/` (PT-23).
    fn heic_fixture(name: &str) -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("fixtures")
            .join(name)
    }

    #[test]
    fn generate_thumbnail_handles_heic_sources() {
        // 64x48 is smaller than THUMB_HEIGHT — kept as-is (never upscaled).
        let bytes =
            generate_thumbnail(&heic_fixture("fixture-64x48.heic")).expect("heic thumbnail");
        let img = image::load_from_memory(&bytes).expect("output should be a JPEG");
        assert_eq!((img.width(), img.height()), (64, 48));
    }

    #[test]
    fn generate_thumbnail_drops_heic_alpha_like_any_jpeg() {
        let bytes =
            generate_thumbnail(&heic_fixture("fixture-alpha-48x48.heic")).expect("heic thumbnail");
        let img = image::load_from_memory(&bytes).expect("output should be a JPEG");
        assert_eq!((img.width(), img.height()), (48, 48));
        assert!(!img.has_alpha());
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
    fn generate_thumbnail_produces_jpeg_under_target_height() {
        let dir = make_temp_dir("gen-large");
        let src = dir.join("big.png");
        make_png(&src, 4000, 3000);

        let bytes = generate_thumbnail(&src).expect("thumbnail should generate");
        assert!(
            bytes.len() > 100,
            "JPEG payload too small: {} bytes",
            bytes.len()
        );
        // The payload is a valid JPEG of the expected size (height <= 160).
        let img = image::load_from_memory(&bytes).expect("JPEG should decode");
        assert!(
            img.height() <= THUMB_HEIGHT,
            "height must be <= {THUMB_HEIGHT}"
        );
        let (w, h) = (img.width() as u64, img.height() as u64);
        assert!(
            w >= h,
            "landscape image keeps its aspect ratio ({}x{})",
            w,
            h
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn generate_thumbnail_keeps_small_images_as_is() {
        let dir = make_temp_dir("gen-small");
        let src = dir.join("tiny.png");
        make_png(&src, 32, 24); // h <= THUMB_HEIGHT: no downscale

        let bytes = generate_thumbnail(&src).expect("small thumbnail should generate");
        let img = image::load_from_memory(&bytes).expect("JPEG should decode");
        assert_eq!(img.height(), 24, "small image must not be re-sized");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn generate_thumbnail_errors_on_unsupported_source() {
        let dir = make_temp_dir("gen-bad");
        let src = dir.join("notes.txt");
        fs::write(&src, b"not an image").expect("file");

        let err = generate_thumbnail(&src).unwrap_err();
        assert!(!err.is_empty());
        fs::remove_dir_all(&dir).ok();
    }

    /// Writes a small valid WebP to `path` — the bytes are WebP whatever the
    /// extension says (PT-50 fixtures are mislabeled on purpose).
    fn make_webp(path: &Path, w: u32, h: u32) {
        let img = image::DynamicImage::new_rgb8(w, h);
        let mut bytes: Vec<u8> = Vec::new();
        {
            let writer: &mut dyn std::io::Write = &mut bytes;
            img.write_with_encoder(image::codecs::webp::WebPEncoder::new_lossless(writer))
                .expect("WebP should be encoded");
        }
        fs::write(path, bytes).expect("file");
    }

    #[test]
    fn generate_thumbnail_decodes_content_over_extension() {
        // PT-50: WebP bytes in a `.jpeg` file — sites serving WebP at `.jpeg`
        // URLs produce exactly this. The extension says JPEG, the content says
        // WebP; the content must win (regression: before PT-50 the JPEG decoder
        // got the WebP bytes and failed with "Illegal start bytes").
        let dir = make_temp_dir("gen-mislabeled");
        let src = dir.join("photo.jpeg");
        make_webp(&src, 400, 300);

        let bytes = generate_thumbnail(&src).expect("mislabeled WebP should thumbnail");
        let img = image::load_from_memory(&bytes).expect("output should be a JPEG");
        assert!(
            img.height() <= THUMB_HEIGHT,
            "height must be <= {THUMB_HEIGHT}"
        );
        let (w, h) = (img.width() as u64, img.height() as u64);
        assert!(
            w >= h,
            "landscape image keeps its aspect ratio ({}x{})",
            w,
            h
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn generate_thumbnail_errors_on_corrupt_content_with_image_extension() {
        // Guessing finds no magic → falls back to the extension → the JPEG
        // decoder rejects the garbage. Corrupt files must keep erroring.
        let dir = make_temp_dir("gen-corrupt");
        let src = dir.join("broken.jpg");
        fs::write(&src, b"this is not an image at all").expect("file");

        let err = generate_thumbnail(&src).unwrap_err();
        assert!(!err.is_empty());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_cache_file_writes_bytes_and_leaves_no_temp_files() {
        let dir = make_temp_dir("write-ok");
        let out = dir.join("cache").join("thumb.jpg");
        let bytes = b"fake jpeg bytes";

        write_cache_file(bytes, &out).expect("write should succeed");
        assert_eq!(fs::read(&out).expect("file should exist"), bytes);
        let leftovers: Vec<_> = fs::read_dir(out.parent().unwrap())
            .expect("read dir")
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("thumb.tmp-"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "temp files must not linger: {leftovers:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_cache_file_errors_when_parent_is_not_creatable() {
        let dir = make_temp_dir("write-bad");
        let blocker = dir.join("blocker");
        fs::write(&blocker, b"a file that is a directory here").expect("blocker");
        let out = blocker.join("thumbs").join("x.jpg"); // parent is a file → mkdir fails
        let err = write_cache_file(b"x", &out).unwrap_err();
        assert!(!err.is_empty());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn base64_encode_matches_known_vectors() {
        assert_eq!(base64_encode(b""), "");
        assert_eq!(base64_encode(b"f"), "Zg==");
        assert_eq!(base64_encode(b"fo"), "Zm8=");
        assert_eq!(base64_encode(b"foo"), "Zm9v");
        assert_eq!(base64_encode(b"foob"), "Zm9vYg==");
        assert_eq!(base64_encode(b"fooba"), "Zm9vYmE=");
        assert_eq!(base64_encode(b"foobar"), "Zm9vYmFy");
        assert_eq!(base64_encode(b"hello world"), "aGVsbG8gd29ybGQ=");
    }

    #[test]
    fn data_uri_prefixes_base64_payload() {
        let uri = data_uri(b"hello world");
        assert!(uri.starts_with("data:image/jpeg;base64,"));
        assert!(uri.ends_with("aGVsbG8gd29ybGQ="));
    }
}
