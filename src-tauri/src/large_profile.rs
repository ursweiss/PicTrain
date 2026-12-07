//! Large-folder profiling (1k+ images) — runs under `cargo test`.
//!
//! Generates a synthetic folder of 1200 tiny PNGs in a temp dir and measures:
//! 1. The folder scan + natural sort (`items_for_paths`),
//! 2. Thumbnail generation throughput (`ensure_thumbnail`, cold cache),
//! 3. The preview cache for a large image (`ensure_preview`).
//!
//! Timings are printed (run with `cargo test -- --nocapture` to see them);
//! the assertions are generous guards against pathological regressions.
#[cfg(test)]
mod tests {
    use std::path::{Path, PathBuf};
    use std::time::Instant;

    use crate::image_list::items_for_paths;
    use crate::preview::{ensure_preview, PREVIEW_MAX_DIM};
    use crate::thumbnails::ensure_thumbnail;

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
            let thumb =
                ensure_thumbnail(Path::new(&item.path), &cache_dir).expect("thumb should generate");
            assert!(thumb.exists());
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
            let thumb = ensure_thumbnail(Path::new(&item.path), &cache_dir)
                .expect("thumb should be cached");
            assert!(thumb.exists());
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

    #[test]
    fn large_image_preview_generation() {
        let dir = make_temp_dir("preview");
        let src = dir.join("big.png");
        let img = image::DynamicImage::new_rgb8(4000, 3000);
        img.save(&src).expect("PNG should be written");
        let cache_dir = dir.join("cache");

        let started = Instant::now();
        let preview = ensure_preview(&src, &cache_dir).expect("preview should generate");
        let cold_ms = started.elapsed().as_millis();
        let preview = preview.expect("large image must produce a preview");
        assert!(preview.path.exists());
        let (w, h) = image::image_dimensions(&preview.path).expect("preview should be readable");
        println!(
            "[profile] 4000x3000 preview (cold): {cold_ms} ms -> {}x{} (long edge <= {PREVIEW_MAX_DIM})",
            w, h
        );
        assert!(w.max(h) <= PREVIEW_MAX_DIM);

        let started = Instant::now();
        let cached = ensure_preview(&src, &cache_dir).expect("preview should be cached");
        let warm_ms = started.elapsed().as_millis();
        println!("[profile] preview cache hit: {warm_ms} ms");
        assert_eq!(Some(preview), cached);

        std::fs::remove_dir_all(&dir).ok();
    }
}
