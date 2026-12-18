//! Pure, testable image-list logic.
//!
//! This module is deliberately free of Tauri and of heavy I/O so it can be
//! unit-tested in isolation: it scans folders, filters to supported formats,
//! natural-sorts by filename and provides wrap-around navigation helpers.

use std::cmp::Ordering;
use std::path::{Path, PathBuf};

use image::ImageFormat;
use serde::{Deserialize, Serialize};

/// An image file plus its display name, as sent to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageItem {
    /// Absolute path to the image file.
    pub path: String,
    /// File name (basename) shown in the UI.
    pub name: String,
}

/// The result of expanding a single image to its folder (PT-14): the folder's
/// images plus the position of the originally opened image within the list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExpandedImages {
    /// The folder's supported images, naturally sorted by file name.
    pub items: Vec<ImageItem>,
    /// The index of the originally opened image within `items`.
    pub index: usize,
    /// Basename of the scanned folder — shown in the frontend's Ask dialog
    /// (PT-14). Derived here so the frontend never splits OS paths itself
    /// (Windows uses backslashes).
    pub folder_name: String,
}

/// Image formats supported by the app (via the `image` crate).
const SUPPORTED_FORMATS: [ImageFormat; 7] = [
    ImageFormat::Jpeg,
    ImageFormat::Png,
    ImageFormat::Tiff,
    ImageFormat::Gif,
    ImageFormat::WebP,
    ImageFormat::Bmp,
    ImageFormat::Ico,
];

/// Returns `true` when the file name of `path` starts with a dot.
///
/// Unix/macOS systems create hidden dotfiles that carry image extensions
/// (e.g. `.photo.jpg`); they would otherwise pass the extension check. The
/// app never shows dotfiles, on any platform.
fn is_dotfile(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with('.'))
}

/// Returns `true` when `path` should be loaded as an image: it has a
/// supported extension and is not a dotfile (see [`is_dotfile`]).
///
/// Format detection goes through the `image` crate's `ImageFormat::from_path`,
/// which is extension-based; only the formats in [`SUPPORTED_FORMATS`] are
/// accepted. The HEIC family (PT-23) is not part of that map — the `image`
/// crate has no HEIF codec — so it is detected via [`crate::heic::is_heic_family`]
/// and decoded through heifer.
pub fn is_supported_image(path: &Path) -> bool {
    !is_dotfile(path)
        && (crate::heic::is_heic_family(path)
            || ImageFormat::from_path(path)
                .map(|fmt| SUPPORTED_FORMATS.contains(&fmt))
                .unwrap_or(false))
}

// ---------------------------------------------------------------------------
// Natural sort
// ---------------------------------------------------------------------------

/// Compares two file names using natural ("human") ordering: digits inside a
/// name are compared numerically, everything else lexicographically
/// (case-insensitively).
///
/// `img2.jpg` < `img10.jpg`; `photo.jpg` < `photo2.jpg`.
pub fn natural_compare(a: &str, b: &str) -> Ordering {
    let a: Vec<char> = a.chars().collect();
    let b: Vec<char> = b.chars().collect();
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        let ac = a[i];
        let bc = b[j];
        if ac.is_ascii_digit() && bc.is_ascii_digit() {
            let (start_i, start_j) = (i, j);
            while i < a.len() && a[i].is_ascii_digit() {
                i += 1;
            }
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            let an: u64 = a[start_i..i]
                .iter()
                .collect::<String>()
                .parse()
                .unwrap_or(u64::MAX);
            let bn: u64 = b[start_j..j]
                .iter()
                .collect::<String>()
                .parse()
                .unwrap_or(u64::MAX);
            match an.cmp(&bn) {
                Ordering::Equal => continue,
                ord => return ord,
            }
        }
        let a_char: String = ac.to_lowercase().collect();
        let b_char: String = bc.to_lowercase().collect();
        match a_char.cmp(&b_char) {
            Ordering::Equal => {}
            ord => return ord,
        }
        i += 1;
        j += 1;
    }
    // One name is a prefix of the other: the shorter one sorts first.
    a.len().cmp(&b.len())
}

/// Sorts `paths` in place by the natural ordering of their file names.
///
/// Entries without a file name sort first (empty name token list).
pub fn natural_sort_paths(paths: &mut [PathBuf]) {
    paths.sort_by(|a, b| {
        let an = a
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        let bn = b
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default();
        natural_compare(&an, &bn)
    });
}

// ---------------------------------------------------------------------------
// Wrap-around navigation
// ---------------------------------------------------------------------------

/// Returns the index of the next image, wrapping from the last to the first.
///
/// `index` is clamped into range first, so out-of-range values are safe.
///
/// These wrap-around helpers are part of the pure core API (the frontend has
/// its own equivalents in `state.js`); they exist here so the navigation
/// contract is defined and unit-tested once in Rust.
#[allow(dead_code)]
pub fn next_index(len: usize, index: usize) -> usize {
    if len == 0 {
        return 0;
    }
    let idx = index.min(len - 1);
    (idx + 1) % len
}

/// Returns the index of the previous image, wrapping from the first to the last.
///
/// `index` is clamped into range first, so out-of-range values are safe.
#[allow(dead_code)]
pub fn prev_index(len: usize, index: usize) -> usize {
    if len == 0 {
        return 0;
    }
    let idx = index.min(len - 1);
    (idx + len - 1) % len
}

// ---------------------------------------------------------------------------
// Folder scanning
// ---------------------------------------------------------------------------

/// Collects supported images under `dir` (recursively when `recursive`).
///
/// Errors abort the whole scan with a descriptive message.
fn collect_images(dir: &Path, recursive: bool, out: &mut Vec<PathBuf>) -> Result<(), String> {
    let entries =
        std::fs::read_dir(dir).map_err(|e| format!("cannot read folder {}: {e}", dir.display()))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("cannot read folder {}: {e}", dir.display()))?;
        let path = entry.path();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        if is_dir {
            if recursive {
                collect_images(&path, true, out)?;
            }
        } else if is_supported_image(&path) {
            out.push(path);
        }
    }
    Ok(())
}

/// Scans `path` (a folder) and returns the supported images found, sorted
/// naturally by file name. `path` must be a folder.
pub fn scan_folder(path: &Path, recursive: bool) -> Result<Vec<PathBuf>, String> {
    let canonical = std::fs::canonicalize(path)
        .map_err(|e| format!("cannot access folder {}: {e}", path.display()))?;
    if !canonical.is_dir() {
        return Err(format!("{} is not a folder", canonical.display()));
    }
    let mut images = Vec::new();
    collect_images(&canonical, recursive, &mut images)?;
    natural_sort_paths(&mut images);
    Ok(images)
}

/// Builds an [`ImageItem`] for a supported image file.
pub fn image_item(path: &Path) -> Result<ImageItem, String> {
    let name = path
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .ok_or_else(|| format!("invalid image path {}", path.display()))?;
    Ok(ImageItem {
        path: path.to_string_lossy().into_owned(),
        name,
    })
}

/// Expands `paths` into a flat list of [`ImageItem`]s.
///
/// Folders are scanned (non-recursively unless `recursive`); supported image
/// files are used as-is. Unsupported, hidden (dotfile) or missing entries are
/// skipped with a warning on stderr. Errors are returned only when a folder
/// exists but cannot be read, or when `path` does not exist at all.
pub fn items_for_paths(paths: &[PathBuf], recursive: bool) -> Result<Vec<ImageItem>, String> {
    let mut items = Vec::new();
    for path in paths {
        if path.is_dir() {
            for image in scan_folder(path, recursive)? {
                items.push(image_item(&image)?);
            }
            continue;
        }
        if !path.exists() {
            eprintln!("skipping missing path {}", path.display());
            continue;
        }
        if is_dotfile(path) {
            eprintln!("skipping dotfile {}", path.display());
            continue;
        }
        if is_supported_image(path) {
            let canonical = std::fs::canonicalize(path)
                .map_err(|e| format!("cannot access {}: {e}", path.display()))?;
            items.push(image_item(&canonical)?);
        } else {
            eprintln!("skipping unsupported file {}", path.display());
        }
    }
    Ok(items)
}

/// Expands a single image file to the folder containing it (PT-14).
///
/// `path` must point at a supported image file — a folder, a dotfile, an
/// unsupported extension or a missing file are errors (callers treat any
/// error as "fall back to the plain single-image open"). The parent folder is
/// scanned exactly like [`scan_folder`] (recursively when `recursive`,
/// dotfiles/unsupported files filtered, natural sort), and the index of
/// `path` within the result is returned so the caller can select the
/// originally opened image.
pub fn expand_single_image(path: &Path, recursive: bool) -> Result<ExpandedImages, String> {
    let canonical = std::fs::canonicalize(path)
        .map_err(|e| format!("cannot access {}: {e}", path.display()))?;
    if canonical.is_dir() {
        return Err(format!(
            "{} is not a single image file",
            canonical.display()
        ));
    }
    if !is_supported_image(&canonical) {
        return Err(format!("{} is not a supported image", canonical.display()));
    }
    let parent = canonical
        .parent()
        .ok_or_else(|| format!("{} has no parent folder", canonical.display()))?;
    let images = scan_folder(parent, recursive)?;
    let items: Vec<ImageItem> = images
        .iter()
        .map(|p| image_item(p))
        .collect::<Result<Vec<_>, String>>()?;
    // Locate the opened image in the sorted list. The scan list is built
    // under the canonical parent, so a direct path match covers every
    // non-symlinked file; a symlinked entry's scan path can differ from the
    // canonical target, so the fallback compares canonically.
    let index = items
        .iter()
        .position(|item| Path::new(&item.path) == canonical.as_path())
        .or_else(|| {
            items.iter().position(|item| {
                std::fs::canonicalize(&item.path)
                    .map(|item_path| item_path == canonical.as_path())
                    .unwrap_or(false)
            })
        })
        .ok_or_else(|| {
            format!(
                "{} was not found in its own folder scan",
                canonical.display()
            )
        })?;
    // The Ask dialog shows the folder's basename; fall back to the full path
    // when the folder has no file name (e.g. a filesystem root).
    let folder_name = parent
        .file_name()
        .and_then(|name| name.to_str())
        .map(|name| name.to_string())
        .unwrap_or_else(|| parent.to_string_lossy().into_owned());
    Ok(ExpandedImages {
        items,
        index,
        folder_name,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    // -- is_supported_image ----------------------------------------------

    #[test]
    fn supported_extensions_are_accepted() {
        for ext in [
            "jpg", "jpeg", "png", "tif", "tiff", "gif", "webp", "bmp", "ico", "heic", "heif", "hif",
        ] {
            let path = PathBuf::from(format!("/tmp/photo.{ext}"));
            assert!(
                is_supported_image(&path),
                "extension {ext} should be supported"
            );
        }
    }

    #[test]
    fn uppercase_extensions_are_accepted() {
        assert!(is_supported_image(Path::new("/tmp/PHOTO.JPG")));
        assert!(is_supported_image(Path::new("/tmp/photo.PNG")));
        // The HEIC family is matched case-insensitively (PT-23).
        assert!(is_supported_image(Path::new("/tmp/PHOTO.HEIC")));
        assert!(is_supported_image(Path::new("/tmp/photo.HiF")));
    }

    #[test]
    fn dotfiles_with_heic_extensions_are_rejected() {
        for name in [".photo.heic", ".photo.HEIC", ".photo.heif"] {
            let path = PathBuf::from(format!("/tmp/{name}"));
            assert!(
                !is_supported_image(&path),
                "{name} should be rejected (dotfile rule)"
            );
        }
    }

    #[test]
    fn unsupported_extensions_are_rejected() {
        // `heics` (sequences) and `avif` are deliberately unsupported (PT-23
        // decisions D2/D3).
        for ext in [
            "txt", "pdf", "svg", "mp4", "raw", "cr2", "json", "zip", "heics", "avif",
        ] {
            let path = PathBuf::from(format!("/tmp/photo.{ext}"));
            assert!(
                !is_supported_image(&path),
                "extension {ext} should not be supported"
            );
        }
    }

    #[test]
    fn files_without_extension_are_rejected() {
        assert!(!is_supported_image(Path::new("/tmp/photo")));
    }

    #[test]
    fn dotfiles_with_image_extensions_are_rejected() {
        for name in [".photo.jpg", ".image-name.png", ".hidden.webp", ".jpg"] {
            let path = PathBuf::from(format!("/tmp/{name}"));
            assert!(
                !is_supported_image(&path),
                "dotfile {name} should be rejected"
            );
        }
    }

    // -- natural sort -----------------------------------------------------

    #[test]
    fn natural_compare_orders_numbers_numerically() {
        assert_eq!(natural_compare("img2.jpg", "img10.jpg"), Ordering::Less);
        assert_eq!(natural_compare("img10.jpg", "img2.jpg"), Ordering::Greater);
        assert_eq!(natural_compare("img2.jpg", "img2.jpg"), Ordering::Equal);
    }

    #[test]
    fn natural_compare_is_case_insensitive_for_text() {
        assert_eq!(natural_compare("Photo.JPG", "photo.jpg"), Ordering::Equal);
        assert_eq!(natural_compare("IMG1.jpg", "img2.jpg"), Ordering::Less);
    }

    #[test]
    fn natural_compare_handles_mixed_runs() {
        assert_eq!(natural_compare("a1b2.jpg", "a1b10.jpg"), Ordering::Less);
        assert_eq!(natural_compare("photo.jpg", "photo2.jpg"), Ordering::Less);
    }

    #[test]
    fn natural_sort_paths_orders_a_folder_of_images() {
        let mut paths = vec![
            PathBuf::from("/tmp/img10.jpg"),
            PathBuf::from("/tmp/img2.jpg"),
            PathBuf::from("/tmp/img1.jpg"),
            PathBuf::from("/tmp/img1b.jpg"),
        ];
        natural_sort_paths(&mut paths);
        let names: Vec<String> = paths
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(
            names,
            vec!["img1.jpg", "img1b.jpg", "img2.jpg", "img10.jpg"]
        );
    }

    // -- wrap-around ------------------------------------------------------

    #[test]
    fn next_index_wraps_from_last_to_first() {
        assert_eq!(next_index(3, 2), 0);
        assert_eq!(next_index(3, 0), 1);
        assert_eq!(next_index(1, 0), 0);
    }

    #[test]
    fn prev_index_wraps_from_first_to_last() {
        assert_eq!(prev_index(3, 0), 2);
        assert_eq!(prev_index(3, 2), 1);
        assert_eq!(prev_index(1, 0), 0);
    }

    #[test]
    fn wrap_around_handles_empty_and_out_of_range_index() {
        assert_eq!(next_index(0, 0), 0);
        assert_eq!(prev_index(0, 0), 0);
        assert_eq!(next_index(3, 99), 0); // clamped to last, then wraps
        assert_eq!(prev_index(3, 99), 1); // clamped to last, then goes back
    }

    // -- folder scanning ---------------------------------------------------

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    #[test]
    fn scan_folder_filters_and_sorts_supported_images() {
        let dir = make_temp_dir("scan");
        for name in ["img10.jpg", "img2.png", "img1.gif", "notes.txt", "skip.pdf"] {
            fs::write(dir.join(name), b"").expect("image file should be written");
        }

        let images = scan_folder(&dir, false).expect("scan should succeed");
        let names: Vec<String> = images
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["img1.gif", "img2.png", "img10.jpg"]);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_folder_non_recursive_ignores_subfolders() {
        let dir = make_temp_dir("nonrecursive");
        fs::write(dir.join("a.jpg"), b"").expect("file");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).expect("subfolder");
        fs::write(sub.join("b.png"), b"").expect("sub image");

        let images = scan_folder(&dir, false).expect("scan should succeed");
        assert_eq!(images.len(), 1);
        assert!(images[0].ends_with("a.jpg"));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_folder_recursive_includes_subfolders() {
        let dir = make_temp_dir("recursive");
        fs::write(dir.join("a.jpg"), b"").expect("file");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).expect("subfolder");
        fs::write(sub.join("b.png"), b"").expect("sub image");
        let sub2 = sub.join("deep");
        fs::create_dir_all(&sub2).expect("deep subfolder");
        fs::write(sub2.join("c.webp"), b"").expect("deep image");

        let images = scan_folder(&dir, true).expect("scan should succeed");
        assert_eq!(images.len(), 3);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_folder_rejects_files_and_missing_folders() {
        let dir = make_temp_dir("bad");
        let file = dir.join("a.jpg");
        fs::write(&file, b"").expect("file");

        let err = scan_folder(&file, false).unwrap_err();
        assert!(err.contains("not a folder"), "unexpected error: {err}");

        let missing = dir.join("does-not-exist");
        let err = scan_folder(&missing, false).unwrap_err();
        assert!(!err.is_empty());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_folder_ignores_dotfiles_with_image_extensions() {
        let dir = make_temp_dir("dotfiles");
        for name in [".photo.jpg", "photo.png", ".thumb.webp", "notes.txt"] {
            fs::write(dir.join(name), b"").expect("file should be written");
        }

        let images = scan_folder(&dir, false).expect("scan should succeed");
        let names: Vec<String> = images
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["photo.png"]);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn scan_folder_recursive_ignores_dotfiles_in_subfolders() {
        let dir = make_temp_dir("dotfiles-recursive");
        fs::write(dir.join(".a.jpg"), b"").expect("file");
        fs::write(dir.join("a.png"), b"").expect("file");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).expect("subfolder");
        fs::write(sub.join(".b.webp"), b"").expect("dotfile");
        fs::write(sub.join("b.gif"), b"").expect("file");

        let images = scan_folder(&dir, true).expect("scan should succeed");
        let names: Vec<String> = images
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        assert_eq!(names, vec!["a.png", "b.gif"]);

        fs::remove_dir_all(&dir).ok();
    }

    // -- items_for_paths ---------------------------------------------------

    #[test]
    fn items_for_paths_expands_files_and_folders() {
        let dir = make_temp_dir("items");
        let file_a = dir.join("a.jpg");
        let file_b = dir.join("b.png");
        let sub = dir.join("folder");
        fs::create_dir_all(&sub).expect("folder");
        fs::write(file_a.clone(), b"").expect("file");
        fs::write(file_b.clone(), b"").expect("file");
        fs::write(sub.join("c.gif"), b"").expect("folder image");

        let paths = vec![file_a, sub];
        let items = items_for_paths(&paths, false).expect("items should build");
        let names: Vec<String> = items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(names, vec!["a.jpg", "c.gif"]);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn items_for_paths_skips_unsupported_and_missing_files() {
        let dir = make_temp_dir("skip");
        let unsupported = dir.join("notes.txt");
        fs::write(&unsupported, b"").expect("file");
        let missing = dir.join("nope.jpg");

        let paths = vec![unsupported, missing];
        let items = items_for_paths(&paths, false).expect("items should build");
        assert!(items.is_empty());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn items_for_paths_skips_dotfiles() {
        let dir = make_temp_dir("dotfile-items");
        let dotfile = dir.join(".photo.jpg");
        let regular = dir.join("photo.png");
        fs::write(&dotfile, b"").expect("file");
        fs::write(&regular, b"").expect("file");

        let paths = vec![dotfile, regular];
        let items = items_for_paths(&paths, false).expect("items should build");
        let names: Vec<String> = items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(names, vec!["photo.png"]);

        fs::remove_dir_all(&dir).ok();
    }

    // -- expand_single_image ---------------------------------------------

    #[test]
    fn expand_single_image_returns_folder_contents_and_index() {
        let dir = make_temp_dir("expand");
        for name in ["a.jpg", "b.png", "c.jpg"] {
            fs::write(dir.join(name), b"").expect("file");
        }

        // Natural sort: a.jpg, b.png, c.jpg — opening the middle image.
        let expanded = expand_single_image(&dir.join("b.png"), false).expect("expand");
        let names: Vec<String> = expanded.items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(names, vec!["a.jpg", "b.png", "c.jpg"]);
        assert_eq!(expanded.index, 1);
        assert_eq!(expanded.items[expanded.index].name, "b.png");
        // The Ask dialog shows the folder's basename.
        assert_eq!(
            expanded.folder_name,
            dir.file_name().unwrap().to_string_lossy()
        );

        // The first and the last position resolve too.
        let first = expand_single_image(&dir.join("a.jpg"), false).expect("expand");
        assert_eq!(first.index, 0);
        let last = expand_single_image(&dir.join("c.jpg"), false).expect("expand");
        assert_eq!(last.index, 2);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expand_single_image_non_recursive_ignores_subfolders() {
        let dir = make_temp_dir("expand-nonrecursive");
        fs::write(dir.join("a.jpg"), b"").expect("file");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).expect("subfolder");
        fs::write(sub.join("b.png"), b"").expect("sub image");

        let expanded = expand_single_image(&dir.join("a.jpg"), false).expect("expand");
        assert_eq!(expanded.items.len(), 1);
        assert_eq!(expanded.items[0].name, "a.jpg");
        assert_eq!(expanded.index, 0);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expand_single_image_recursive_includes_subfolders() {
        let dir = make_temp_dir("expand-recursive");
        fs::write(dir.join("a.jpg"), b"").expect("file");
        let sub = dir.join("sub");
        fs::create_dir_all(&sub).expect("subfolder");
        fs::write(sub.join("b.png"), b"").expect("sub image");
        let deep = sub.join("deep");
        fs::create_dir_all(&deep).expect("deep subfolder");
        fs::write(deep.join("c.webp"), b"").expect("deep image");

        let expanded = expand_single_image(&dir.join("a.jpg"), true).expect("expand");
        let names: Vec<String> = expanded.items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(names, vec!["a.jpg", "b.png", "c.webp"]);
        assert_eq!(expanded.index, 0);

        // Opening an image inside a sub-folder expands *its* parent folder
        // (the containing folder, recursively), not the original root.
        let from_sub = expand_single_image(&sub.join("b.png"), true).expect("expand");
        let sub_names: Vec<String> = from_sub.items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(sub_names, vec!["b.png", "c.webp"]);
        assert_eq!(from_sub.index, 0);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expand_single_image_ignores_dotfiles_and_unsupported_files() {
        let dir = make_temp_dir("expand-filter");
        fs::write(dir.join("photo.png"), b"").expect("file");
        fs::write(dir.join(".hidden.jpg"), b"").expect("dotfile");
        fs::write(dir.join("notes.txt"), b"").expect("unsupported");

        let expanded = expand_single_image(&dir.join("photo.png"), false).expect("expand");
        let names: Vec<String> = expanded.items.iter().map(|i| i.name.clone()).collect();
        assert_eq!(names, vec!["photo.png"]);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expand_single_image_rejects_folders_unsupported_and_missing_paths() {
        let dir = make_temp_dir("expand-errors");
        fs::write(dir.join("a.jpg"), b"").expect("file");
        fs::write(dir.join("notes.txt"), b"").expect("file");
        fs::write(dir.join(".hidden.jpg"), b"").expect("dotfile");

        // A directory is not a single image.
        let err = expand_single_image(&dir, false).unwrap_err();
        assert!(
            err.contains("not a single image"),
            "unexpected error: {err}"
        );

        // Unsupported files and dotfiles are rejected.
        let err = expand_single_image(&dir.join("notes.txt"), false).unwrap_err();
        assert!(
            err.contains("not a supported image"),
            "unexpected error: {err}"
        );
        let err = expand_single_image(&dir.join(".hidden.jpg"), false).unwrap_err();
        assert!(
            err.contains("not a supported image"),
            "unexpected error: {err}"
        );

        // A missing path errors with a descriptive message.
        let err = expand_single_image(&dir.join("missing.jpg"), false).unwrap_err();
        assert!(err.contains("cannot access"), "unexpected error: {err}");

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn expanded_images_serializes_camel_case() {
        let expanded = ExpandedImages {
            items: vec![ImageItem {
                path: "/tmp/a.jpg".to_string(),
                name: "a.jpg".to_string(),
            }],
            index: 0,
            folder_name: "tmp".to_string(),
        };
        let json = serde_json::to_value(&expanded).expect("should serialize");
        assert!(json["items"].is_array());
        assert_eq!(json["index"], 0);
        assert_eq!(json["folderName"], "tmp");
    }
}
