//! Cache commands: folder statistics and the Clear / Cleanup actions.
//!
//! `get_cache_info` reports the current sizes of the cache folders
//! (thumbnails + full-size transcodes, PT-23). `clear_cache` deletes
//! everything in them — the Clear-cache button in the settings modal uses
//! it. `cleanup_cache` applies the age/size boundaries (or
//! a full clear in neverCache mode) — the frontend calls it after persisting
//! settings, passing the source paths of images currently on screen so they are kept.
//!
//! All cleanup paths are best-effort: only files that were actually removed count, and a missing cache folder is not an error.

use std::path::PathBuf;

/// Statistics for the cache folders.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    /// Thumbnails folder statistics.
    pub thumbnails: crate::cache_policy::FolderCacheInfo,
    /// Full-size transcode folder statistics (HEIC viewing copies, PT-23).
    pub full: crate::cache_policy::FolderCacheInfo,
}

/// Loads the cache policy from disk. A failure falls back to the default (fast) mode — cleanup must never block on a corrupt settings file.
fn cache_policy() -> crate::settings::CachePolicy {
    let Some(data_dir) = dirs::data_dir() else {
        return crate::settings::CachePolicy::default();
    };
    crate::settings::load_settings(&crate::settings::settings_path(&data_dir)).cache_policy
}

/// Returns the app cache directory (the thumbnail cache and the full-size
/// transcode cache folders live inside it).
fn cache_dir() -> Result<PathBuf, String> {
    dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())
}

/// Merges two cleanup outcomes (a sweep now spans both cache folders).
fn merge_outcomes(
    a: crate::cache_policy::CleanupOutcome,
    b: crate::cache_policy::CleanupOutcome,
) -> crate::cache_policy::CleanupOutcome {
    crate::cache_policy::CleanupOutcome {
        removed_bytes: a.removed_bytes + b.removed_bytes,
        removed_files: a.removed_files + b.removed_files,
    }
}

/// Computes the keep prefixes for `keep_sources` (source images currently on screen).
fn keep_prefixes(keep_sources: Option<Vec<String>>) -> Vec<String> {
    keep_sources
        .map(|v| crate::cache_policy::keep_prefixes(&v))
        .unwrap_or_default()
}

/// Reports the current statistics of the cache folders (thumbnails +
/// full-size transcodes).
#[tauri::command]
pub fn get_cache_info() -> Result<CacheInfo, String> {
    let dir = cache_dir()?;
    Ok(CacheInfo {
        thumbnails: crate::cache_policy::folder_info(&crate::thumbnails::thumbnails_dir(&dir)),
        full: crate::cache_policy::folder_info(&crate::full_images::full_dir(&dir)),
    })
}

/// Deletes everything in the cache folders (thumbnails + full-size
/// transcodes), keeping files for images passed as `keep_sources`. The
/// folders themselves are kept; only regular files are removed.
#[tauri::command]
pub async fn clear_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let dir = cache_dir()?;
            let thumbnails =
                crate::cache_policy::clear_folder(&crate::thumbnails::thumbnails_dir(&dir), &keep);
            let full =
                crate::cache_policy::clear_folder(&crate::full_images::full_dir(&dir), &keep);
            Ok(merge_outcomes(thumbnails, full))
        },
    )
    .await
    .map_err(|e| format!("clear cache task failed: {e}"))?
}

/// Applies the current cache policy to both cache folders (sweep in
/// limited/onExit mode, clear in neverCache mode), each under its own folder
/// limits. Files for images passed as `keep_sources` are kept.
#[tauri::command]
pub async fn cleanup_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let policy = cache_policy();
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let dir = cache_dir()?;
            let thumbnails = crate::cache_policy::apply_policy(
                &crate::thumbnails::thumbnails_dir(&dir),
                &policy,
                &policy.thumbnails,
                &keep,
            );
            let full = crate::cache_policy::apply_policy(
                &crate::full_images::full_dir(&dir),
                &policy,
                &policy.full,
                &keep,
            );
            Ok(merge_outcomes(thumbnails, full))
        },
    )
    .await
    .map_err(|e| format!("cleanup task failed: {e}"))?
}
