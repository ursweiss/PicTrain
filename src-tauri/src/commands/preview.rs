//! Preview Tauri commands.
//!
//! `ensure_preview` generates (or returns) the downscaled preview for a large
//! image and grants the asset protocol scope for the preview cache directory,
//! so the frontend can render the preview via `convertFileSrc`. In neverCache
//! mode (cache policy) no preview is generated or cached: the command returns
//! `null` and the frontend loads the original file as-is.
//!
//! The command is `async` and the heavy work (image decode + resize + disk
//! write) runs via `spawn_blocking`, so a 6000x4000 photo never freezes the
//! main thread. Returns `null` when the image is small enough to be served
//! as-is — the frontend then loads the original file.

use std::path::PathBuf;

use tauri::Manager;

/// Ensures a preview exists for `path` and returns its cache path plus the
/// original image's dimensions, or `null` when no preview is generated — either
/// because the image is small enough to serve as-is, or because neverCache mode
/// disables the preview cache (the frontend loads the original file).
#[tauri::command]
pub async fn ensure_preview(
    app: tauri::AppHandle,
    path: String,
) -> Result<Option<crate::preview::PreviewInfo>, String> {
    // neverCache mode: nothing is written to disk — skip the generation entirely
    // (but keep the same existence-error contract as the disk path).
    if crate::commands::cache_never_cache() {
        let source = PathBuf::from(&path);
        if !source.exists() {
            return Err(format!("image {} does not exist", source.display()));
        }
        return Ok(None); // serve the original file as-is, like small images
    }

    // Grant asset-protocol access to the previews directory so the frontend can
    // render generated previews. Idempotent; kept on the async task.
    let cache_dir = dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
    let previews_dir = crate::preview::previews_dir(&cache_dir);
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_directory(previews_dir, true);

    // Heavy work off the main thread.
    tauri::async_runtime::spawn_blocking(
        move || -> Result<Option<crate::preview::PreviewInfo>, String> {
            let source = PathBuf::from(path);
            if !source.exists() {
                return Err(format!("image {} does not exist", source.display()));
            }
            let cache_dir =
                dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
            crate::preview::ensure_preview(&source, &cache_dir)
        },
    )
    .await
    .map_err(|e| format!("preview task failed: {e}"))?
}
