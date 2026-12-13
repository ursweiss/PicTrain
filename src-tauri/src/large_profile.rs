//! Large-folder profiling (1k+ images) — runs under `cargo test`.
//!
//! Generates a synthetic folder of 1200 tiny PNGs in a temp dir and measures:
//! 1. The folder scan + natural sort (`items_for_paths`),
//! 2. Thumbnail generation throughput (generate + atomic write, cold cache)
//!    and warm-cache reads.
//!
//! Timings are printed (run with `cargo test -- --nocapture` to see them);
//! the assertions are generous guards against pathological regressions.
#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    use crate::image_list::items_for_paths;
    use crate::thumbnails::{cache_path, file_mtime_secs, generate_thumbnail, write_cache_file};

    const IMAGE_COUNT: usize = 1200;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-large-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    /// Writes `IMAGE_COUNT` tiny valid PNGs into `dir`.
    fn make_large_folder(tag: &str) -> PathBuf {
        let dir = make_temp_dir(tag);
        for i in 0..IMAGE_COUNT {
            let path = dir.join(format!("img{:04}.png", i));
            let img = image::DynamicImage::new_rgb8(64, 48);
            img.save(&path).expect("PNG should be written");
        }
        dir
    }

    #[test]
    fn large_folder_scan_and_thumbnail_throughput() {
        let dir = make_large_folder("scan");
        let cache_dir = dir.join("cache");

        // --- Scan + natural sort ──────────────────────────────────────
        let started = Instant::now();
        let items =
            items_for_paths(std::slice::from_ref(&dir), false).expect("scan should succeed");
        let scan_ms = started.elapsed().as_millis();

        assert_eq!(items.len(), IMAGE_COUNT);
        assert!(items[0].name.ends_with("img0000.png"));
        assert!(items[IMAGE_COUNT - 1].name.ends_with("img1199.png"));
        println!(
            "[profile] scan+sort of {IMAGE_COUNT} images: {scan_ms} ms ({:.1} us/image)",
            scan_ms as f64 * 1000.0 / IMAGE_COUNT as f64
        );

        // --- Thumbnail generation (cold cache) ────────────────────────
        let started = Instant::now();
        let mut total = 0usize;
        for item in &items {
            let path = Path::new(&item.path);
            let bytes = generate_thumbnail(path).expect("thumb should generate");
            let mtime = file_mtime_secs(path).expect("mtime should be readable");
            let out = cache_path(&cache_dir, path, mtime);
            write_cache_file(&bytes, &out).expect("thumb should be written");
            assert!(out.exists());
            total += 1;
        }
        let thumb_ms = started.elapsed().as_millis();
        println!(
            "[profile] {total} cold-cache thumbnails: {thumb_ms} ms total ({:.1} ms/thumbnail)",
            thumb_ms as f64 / total as f64
        );

        // --- Thumbnail cache hits (warm cache) ────────────────────────
        let started = Instant::now();
        for item in &items {
            let path = Path::new(&item.path);
            let mtime = file_mtime_secs(path).expect("mtime should be readable");
            let out = cache_path(&cache_dir, path, mtime);
            assert!(out.exists(), "thumb should be cached: {out:?}");
        }
        let warm_ms = started.elapsed().as_millis();
        println!(
            "[profile] {total} warm-cache thumbnails: {warm_ms} ms total ({:.2} ms/thumbnail)",
            warm_ms as f64 / total as f64
        );

        // Generous bounds — the assertions above are the real guards.
        assert!(
            scan_ms < 60_000,
            "scan took {scan_ms} ms — suspiciously slow"
        );
        assert!(
            thumb_ms < 300_000,
            "thumbnails took {thumb_ms} ms — suspiciously slow"
        );

        std::fs::remove_dir_all(&dir).ok();
    }
}
