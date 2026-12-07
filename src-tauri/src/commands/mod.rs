//! Tauri commands: thin wrappers around the pure logic in `image_list`,
//! `settings`, `thumbnails` and `preview`.
//!
//! Heavy commands (folder scans, thumbnail/preview generation) are `async`
//! and run their blocking work via `tauri::async_runtime::spawn_blocking`,
//! so they never freeze the main thread.

pub mod images;
pub mod preview;
pub mod settings;
pub mod thumbnails;
