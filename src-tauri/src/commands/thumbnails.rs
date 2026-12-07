//! Thumbnail Tauri commands.
//!
//! `ensure_thumbnail` generates (or returns) the cached thumbnail for an
//! image file and grants the asset protocol scope for the thumbnail cache
//! directory, so the frontend can render the thumbnail via `convertFileSrc`.
//!
//! The command is `async` and the heavy work (image decode + resize + disk
//! write) runs via `spawn_blocking`, so thumbnail generation never freezes
//! the main thread.

use std::path::PathBuf;

use tauri::Manager;

/// Ensures a thumbnail exists for `path` and returns its absolute cache path.
///
/// The thumbnail is generated on first use and cached on disk; the cache is
/// keyed by the source path and modification time, so replaced images
/// regenerate automatically.
#[tauri::command]
pub async fn ensure_thumbnail(app: tauri::AppHandle, path: String) -> Result<String, String> {
    // Grant asset-protocol access to the thumbnails directory so the
    // frontend can render the generated thumbnails. Idempotent.
    let cache_dir = dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
    let thumbs_dir = crate::thumbnails::thumbnails_dir(&cache_dir);
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_directory(thumbs_dir, true);

    // Heavy work off the main thread.
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        let source = PathBuf::from(path);
        if !source.exists() {
            return Err(format!("image {} does not exist", source.display()));
        }
        let cache_dir =
            dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
        let thumb = crate::thumbnails::ensure_thumbnail(&source, &cache_dir)?;
        Ok(thumb.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("thumbnail task failed: {e}"))?
}
