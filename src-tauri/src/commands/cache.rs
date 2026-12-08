//! Cache commands: folder statistics and the Clear / Cleanup actions.
//!
//! `get_cache_info` reports the current size of each cache folder (thumbnails,
//! previews). `clear_cache` deletes everything in both folders — the Clear-cache
//! button in the settings modal uses it. `cleanup_cache` applies the age/size
//! boundaries (or a full clear in neverCache mode) — the frontend calls it after
//! persisting settings, passing the source paths of images currently on screen so they are kept.
//!
//! All cleanup paths are best-effort: only files that were actually removed count, and a missing cache folder is not an error.

use std::path::PathBuf;

/// Statistics for both cache folders.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CacheInfo {
    /// Thumbnails folder statistics.
    pub thumbnails: crate::cache_policy::FolderCacheInfo,
    /// Previews folder statistics.
    pub previews: crate::cache_policy::FolderCacheInfo,
}

/// Loads the cache policy from disk. A failure falls back to the default (fast) mode — cleanup must never block on a corrupt settings file.
fn cache_policy() -> crate::settings::CachePolicy {
    let Some(data_dir) = dirs::data_dir() else {
        return crate::settings::CachePolicy::default();
    };
    crate::settings::load_settings(&crate::settings::settings_path(&data_dir)).cache_policy
}

/// Returns the cache folders for `cache_dir` (thumbnails + previews).
fn cache_dirs() -> Result<(PathBuf, PathBuf), String> {
    let cache_dir = dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?;
    Ok((
        crate::thumbnails::thumbnails_dir(&cache_dir),
        crate::preview::previews_dir(&cache_dir),
    ))
}

/// Computes the keep prefixes for `keep_sources` (source images currently on screen).
fn keep_prefixes(keep_sources: Option<Vec<String>>) -> Vec<String> {
    keep_sources
        .map(|v| crate::cache_policy::keep_prefixes(&v))
        .unwrap_or_default()
}

/// Reports the current statistics of both cache folders.
#[tauri::command]
pub fn get_cache_info() -> Result<CacheInfo, String> {
    let (thumbnails, previews) = cache_dirs()?;
    Ok(CacheInfo {
        thumbnails: crate::cache_policy::folder_info(&thumbnails),
        previews: crate::cache_policy::folder_info(&previews),
    })
}

/// Deletes everything in both cache folders, keeping files for images passed as `keep_sources`.
/// The folders themselves are kept; only regular files are removed.
#[tauri::command]
pub async fn clear_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let (thumbnails, previews) = cache_dirs()?;
            let mut outcome = crate::cache_policy::CleanupOutcome {
                removed_bytes: 0,
                removed_files: 0,
            };
            let thumbs = crate::cache_policy::clear_folder(&thumbnails, &keep);
            let previews = crate::cache_policy::clear_folder(&previews, &keep);
            outcome.removed_bytes += thumbs.removed_bytes + previews.removed_bytes;
            outcome.removed_files += thumbs.removed_files + previews.removed_files;
            Ok(outcome)
        },
    )
    .await
    .map_err(|e| format!("clear cache task failed: {e}"))?
}

/// Applies the current cache policy to both folders (sweep in limited/onExit mode,
/// clear in neverCache mode). Files for images passed as `keep_sources` are kept.
#[tauri::command]
pub async fn cleanup_cache(
    keep_sources: Option<Vec<String>>,
) -> Result<crate::cache_policy::CleanupOutcome, String> {
    let policy = cache_policy();
    let keep = keep_prefixes(keep_sources);
    tauri::async_runtime::spawn_blocking(
        move || -> Result<crate::cache_policy::CleanupOutcome, String> {
            let (thumbnails, previews) = cache_dirs()?;
            Ok(crate::cache_policy::apply_policy(
                &thumbnails,
                &previews,
                &policy,
                &keep,
            ))
        },
    )
    .await
    .map_err(|e| format!("cleanup task failed: {e}"))?
}
