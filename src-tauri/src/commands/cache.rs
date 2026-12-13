//! Cache commands: folder statistics and the Clear / Cleanup actions.
//!
//! `get_cache_info` reports the current size of the thumbnail cache folder.
//! `clear_cache` deletes everything in it — the Clear-cache button in the
//! settings modal uses it. `cleanup_cache` applies the age/size boundaries (or
//! a full clear in neverCache mode) — the frontend calls it after persisting
//! settings, passing the source paths of images currently on screen so they are kept.
//!
//! All cleanup paths are best-effort: only files that were actually removed count, and a missing cache folder is not an error.

use std::path::PathBuf;

/// Statistics for the thumbnail cache folder.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    /// Thumbnails folder statistics.
    pub thumbnails: crate::cache_policy::FolderCacheInfo,
}

/// Loads the cache policy from disk. A failure falls back to the default (fast) mode — cleanup must never block on a corrupt settings file.
fn cache_policy() -> crate::settings::CachePolicy {
    let Some(data_dir) = dirs::data_dir() else {
        return crate::settings::CachePolicy::default();
    };
    crate::settings::load_settings(&crate::settings::settings_path(&data_dir)).cache_policy
}

/// Returns the thumbnail cache folder for `cache_dir`.
fn cache_dir() -> Result<PathBuf, String> {
    let dir = dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
    Ok(crate::thumbnails::thumbnails_dir(&dir))
}

/// Computes the keep prefixes for `keep_sources` (source images currently on screen).
fn keep_prefixes(keep_sources: Option<Vec<String>>) -> Vec<String> {
    keep_sources
        .map(|v| crate::cache_policy::keep_prefixes(&v))
        .unwrap_or_default()
}

/// Reports the current statistics of the thumbnail cache folder.
#[tauri::command]
pub fn get_cache_info() -> Result<CacheInfo, String> {
    let thumbnails = cache_dir()?;
    Ok(CacheInfo {
        thumbnails: crate::cache_policy::folder_info(&thumbnails),
    })
}

/// Deletes everything in the thumbnail cache folder, keeping files for images passed as `keep_sources`.
/// The folder itself is kept; only regular files are removed.
#[tauri::command]
pub async fn clear_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let thumbnails = cache_dir()?;
            Ok(crate::cache_policy::clear_folder(&thumbnails, &keep))
        },
    )
    .await
    .map_err(|e| format!("clear cache task failed: {e}"))?
}

/// Applies the current cache policy to the thumbnail folder (sweep in limited/onExit mode,
/// clear in neverCache mode). Files for images passed as `keep_sources` are kept.
#[tauri::command]
pub async fn cleanup_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let policy = cache_policy();
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let thumbnails = cache_dir()?;
            Ok(crate::cache_policy::apply_policy(
                &thumbnails,
                &policy,
                &keep,
            ))
        },
    )
    .await
    .map_err(|e| format!("cleanup task failed: {e}"))?
}
