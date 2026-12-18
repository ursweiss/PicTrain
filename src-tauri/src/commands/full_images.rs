//! Full-size transcode command (PT-23).
//!
//! `ensure_transcoded_image` produces the JPEG viewing copy a HEIC file is
//! displayed through (the webview cannot render HEIC — plan §2/§3) and
//! grants asset-protocol scope for the full-cache directory so the frontend
//! can render it via `convertFileSrc`. The heavy decode runs via
//! `spawn_blocking` (HEVC decoding is CPU-bound; the viewer loads one image
//! at a time), with the same mode contract as `ensure_thumbnail`: disk modes
//! return the cache path, neverCache returns an in-memory data URI.

use std::path::PathBuf;

use tauri::Manager;

/// Ensures a full-size viewing copy exists for `path` (a HEIC-family file) —
/// see the module docs for the mode contract.
#[tauri::command]
pub async fn ensure_transcoded_image(
    app: tauri::AppHandle,
    path: String,
) -> Result<crate::full_images::TranscodeResult, String> {
    let source = PathBuf::from(&path);
    if !source.exists() {
        return Err(format!("image {} does not exist", source.display()));
    }
    if !crate::heic::is_heic_family(&source) {
        return Err(format!(
            "{} is not a HEIC-family file — the full-size transcode is HEIC-only",
            source.display()
        ));
    }

    // Same cache-policy read as the thumbnail command (cheap per call; a
    // failure falls back to disk modes).
    let disk_write = !crate::commands::cache_never_cache();
    let cache_dir = if disk_write {
        Some(dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?)
    } else {
        None
    };
    let cache_dir_for_grant = cache_dir.clone();

    let outcome = tauri::async_runtime::spawn_blocking(move || {
        crate::full_images::ensure_transcoded(&source, cache_dir.as_deref(), disk_write)
    })
    .await
    .map_err(|e| format!("ensure_transcoded_image task failed: {e}"))??;

    // Grant asset-protocol access to the full-cache directory so the frontend
    // can render the cached copy (idempotent; disk modes only).
    if let (Some(_), Some(cache_dir)) = (&outcome.path, cache_dir_for_grant) {
        let scope = app.asset_protocol_scope();
        let _ = scope.allow_directory(crate::full_images::full_dir(&cache_dir), true);
    }
    Ok(outcome)
}
