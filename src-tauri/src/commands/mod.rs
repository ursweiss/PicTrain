//! Tauri commands: thin wrappers around the pure logic in `image_list`,
//! `settings`, `thumbnails` and `preview`.
//!
//! Heavy commands (folder scans, thumbnail/preview generation) are `async`
//! and run their blocking work via `tauri::async_runtime::spawn_blocking`,
//! so they never freeze the main thread.

pub mod cache;
pub mod images;
pub mod preview;
pub mod settings;
pub mod thumbnails;

/// Loads the cache policy mode and returns `true` when disk caching is disabled
/// (neverCache). Cheap best-effort read — a failure falls back to limited.
pub(crate) fn cache_never_cache() -> bool {
    let Some(data_dir) = dirs::data_dir() else {
        return false;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    settings.cache_policy.mode == crate::settings::CachePolicyMode::NeverCache
}
