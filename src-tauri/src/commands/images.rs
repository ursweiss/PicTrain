//! Image-related Tauri commands.
//!
//! Each command is a thin wrapper over the pure logic in `image_list`:
//! resolve paths, expand folders into image items, and grant the asset
//! protocol scope for the paths so the frontend can render them with
//! `convertFileSrc`.
//!
//! Heavy commands (folder scans) are `async` and run their blocking work via
//! `spawn_blocking`, so a 1k+ image folder never freezes the main thread.

use std::path::{Path, PathBuf};

use tauri::Manager;

use crate::image_list::{
    image_item, items_for_paths, scan_folder as scan_images, ExpandedImages, ImageItem,
};

/// Grants asset-protocol access to `paths` so they can be rendered through
/// `convertFileSrc`. Files are allowed individually; folders (and their
/// non-recursive or recursive contents) are allowed as directories.
fn grant_asset_scope(
    app: &tauri::AppHandle,
    paths: &[PathBuf],
    recursive: bool,
) -> Result<(), String> {
    let scope = app.asset_protocol_scope();
    for path in paths {
        if path.is_dir() {
            let canonical = std::fs::canonicalize(path)
                .map_err(|e| format!("cannot access folder {}: {e}", path.display()))?;
            scope
                .allow_directory(canonical, recursive)
                .map_err(|e| format!("cannot grant asset access to {}: {e}", path.display()))?;
        } else if path.exists() {
            let canonical = std::fs::canonicalize(path)
                .map_err(|e| format!("cannot access {}: {e}", path.display()))?;
            scope
                .allow_file(canonical)
                .map_err(|e| format!("cannot grant asset access to {}: {e}", path.display()))?;
        }
    }
    Ok(())
}

/// Reads the expand-mode setting so folder scans respect it. Folder opens are
/// recursive only in `always-recursive` mode (PT-14 merged the former
/// `recursive` boolean into `expandMode`). Falls back to `false`
/// (non-recursive) when the settings cannot be read.
fn folder_recursive() -> bool {
    let Some(data_dir) = dirs::data_dir() else {
        return false;
    };
    crate::settings::load_settings(&crate::settings::settings_path(&data_dir))
        .folder_handling
        .expand_mode
        == crate::settings::ExpandMode::AlwaysRecursive
}

/// Opens files and folders into a flat list of images.
///
/// - Supported image files are used as-is.
/// - Folders are scanned (non-recursively unless the settings enable
///   subfolder support).
/// - Dotfiles (file names starting with `.`, e.g. `.photo.jpg`) are ignored
///   on all platforms, even when their extension is supported.
///
/// Folders are scanned with the current recursion setting; the result is
/// sorted naturally by file name.
#[tauri::command]
pub async fn open_images(
    app: tauri::AppHandle,
    paths: Vec<String>,
) -> Result<Vec<ImageItem>, String> {
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ImageItem>, String> {
        let recursive = folder_recursive();
        grant_asset_scope(&app, &paths, recursive)?;
        let items = items_for_paths(&paths, recursive)?;
        if items.is_empty() {
            return Err("no supported images found in the selected paths".to_string());
        }
        Ok(items)
    })
    .await
    .map_err(|e| format!("open_images task failed: {e}"))?
}

/// Expands a single image file to the folder containing it (PT-14): returns
/// the folder's supported images (naturally sorted) plus the index of the
/// opened image, so the frontend can select it.
///
/// `recursive` is a parameter — not read from the settings — because the
/// frontend's Ask flow scans non-recursive first (detection) and possibly
/// recursive second (the user's choice). Errors (folder path, unsupported or
/// missing file, unreadable folder) tell the frontend to fall back to the
/// plain single-image open.
#[tauri::command]
pub async fn expand_single_image(
    app: tauri::AppHandle,
    path: String,
    recursive: bool,
) -> Result<ExpandedImages, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<ExpandedImages, String> {
        let expanded = crate::image_list::expand_single_image(Path::new(&path), recursive)?;
        // Grant asset access for the whole list: the opened file and its
        // parent folder (recursively when asked for). The scan list lives
        // under the canonical parent, so the directory grant covers it.
        let canonical = std::fs::canonicalize(&path)
            .map_err(|e| format!("cannot access {}: {e}", Path::new(&path).display()))?;
        let parent = canonical
            .parent()
            .ok_or_else(|| format!("{} has no parent folder", canonical.display()))?
            .to_path_buf();
        grant_asset_scope(&app, &[canonical, parent], recursive)?;
        Ok(expanded)
    })
    .await
    .map_err(|e| format!("expand_single_image task failed: {e}"))?
}

/// Scans a single folder and returns its supported images, sorted naturally
/// by file name.
#[tauri::command]
pub async fn scan_folder(app: tauri::AppHandle, path: String) -> Result<Vec<ImageItem>, String> {
    let path = PathBuf::from(path);
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<ImageItem>, String> {
        let recursive = folder_recursive();
        grant_asset_scope(&app, std::slice::from_ref(&path), recursive)?;
        let images = scan_images(&path, recursive)?;
        if images.is_empty() {
            return Err(format!("no supported images found in {}", path.display()));
        }
        images.iter().map(|p| image_item(p)).collect()
    })
    .await
    .map_err(|e| format!("scan_folder task failed: {e}"))?
}

/// Returns the paths to open at launch: the CLI arguments plus any files the
/// OS reported through `RunEvent::Opened` before the frontend read them
/// (macOS Finder "Open With" delivers files as events, not argv — the event
/// can land while the webview is still loading). Duplicates are dropped,
/// argument order is kept.
///
/// Only the main window gets these: extra windows from the single-instance
/// hand-off (PT-51) receive their paths through the `file-opened` event and
/// must not re-open the first launch's argv.
#[tauri::command]
pub fn get_startup_paths(
    window: tauri::Window,
    opened: tauri::State<'_, std::sync::Mutex<Vec<String>>>,
) -> Vec<String> {
    if window.label() != "main" {
        return Vec::new();
    }
    let argv = crate::parse_startup_paths(std::env::args().skip(1));
    let pending = opened.lock().unwrap_or_else(|e| e.into_inner());
    crate::merge_startup_paths(argv, &pending)
}
