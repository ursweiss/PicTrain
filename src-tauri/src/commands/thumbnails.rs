//! Thumbnail Tauri commands.
//!
//! `ensure_thumbnail` generates (or returns) the cached thumbnail for an image
//! file and grants the asset protocol scope for the thumbnail cache directory,
//! so the frontend can render the thumbnail via `convertFileSrc`. In neverCache
//! mode (cache policy) nothing is written to disk: the command returns an
//! in-memory data URI instead and no asset scope is granted.
//!
//! The command is `async` and the heavy work (image decode + resize + disk
//! write) runs via `spawn_blocking`, so thumbnail generation never freezes
//! the main thread.

use std::path::PathBuf;

use tauri::Manager;

/// Ensures a thumbnail exists for `path` and returns it — either the absolute cache
/// path (disk modes) or an in-memory data URI (neverCache mode).
///
/// The thumbnail is generated on first use and cached on disk; the cache is
/// keyed by the source path and modification time, so replaced images
/// regenerate automatically. In neverCache mode the thumbnail is generated in
/// memory and returned as a data URI — nothing touches disk.
#[tauri::command]
pub async fn ensure_thumbnail(
    app: tauri::AppHandle,
    path: String,
) -> Result<crate::thumbnails::ThumbnailResult, String> {
    // Load the cache policy mode (cheap best-effort read; a failure falls back to limited).
    let never_cache = crate::commands::cache_never_cache();

    // Grant asset-protocol access to the thumbnails directory so the frontend can
    // render generated thumbnails (disk modes only — neverCache writes nothing and needs no cache dir). Idempotent.
    if !never_cache {
        let cache_dir =
            dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
        let thumbs_dir = crate::thumbnails::thumbnails_dir(&cache_dir);
        let scope = app.asset_protocol_scope();
        let _ = scope.allow_directory(thumbs_dir, true);
    }

    // Heavy work off the main thread.
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::thumbnails::ThumbnailResult, String> {
            let source = PathBuf::from(path);
            if !source.exists() {
                return Err(format!("image {} does not exist", source.display()));
            }
            if never_cache {
                let data_uri = crate::thumbnails::generate_thumbnail_data_uri(&source)?;
                return Ok(crate::thumbnails::ThumbnailResult::memory(data_uri));
            }
            let cache_dir =
                dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
            let thumb = crate::thumbnails::ensure_thumbnail(&source, &cache_dir)?;
            Ok(crate::thumbnails::ThumbnailResult::file(thumb))
        },
    )
    .await
    .map_err(|e| format!("thumbnail task failed: {e}"))?
}
