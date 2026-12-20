//! Tauri commands: thin wrappers around the pure logic in `image_list`,
//! `settings`, `thumbnails`, `full_images` (HEIC transcodes, PT-23),
//! `cache_policy`, `power` (slideshow sleep inhibition, PT-33),
//! `update_support` (installation-type detection for in-app updates, PT-5),
//! `system_locale` (OS locale tag for date/time formatting, PT-40) and
//! `platform` (OS family for modifier-key naming, PT-38).
//!
//! Heavy commands are `async`: cache cleanup runs its blocking work via
//! `tauri::async_runtime::spawn_blocking`, and thumbnail generation queues onto
//! the bounded worker pool in `thumb_worker` — none of them freeze the main thread.

pub mod cache;
pub mod full_images;
pub mod images;
pub mod locale;
pub mod platform;
pub mod power;
pub mod settings;
pub mod thumbnails;
pub mod update;

/// Loads the cache policy mode and returns `true` when disk caching is disabled
/// (neverCache). Cheap best-effort read — a failure falls back to limited.
pub(crate) fn cache_never_cache() -> bool {
    let Some(data_dir) = dirs::data_dir() else {
        return false;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    settings.cache_policy.mode == crate::settings::CachePolicyMode::NeverCache
}
