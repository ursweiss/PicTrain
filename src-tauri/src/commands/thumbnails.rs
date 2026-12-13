//! Thumbnail Tauri commands (bounded worker pool).
//!
//! `ensure_thumbnail` generates (or returns) the cached thumbnail for an image
//! file and grants the asset protocol scope for the thumbnail cache directory,
//! so the frontend can render the thumbnail via `convertFileSrc`. All heavy work
//! goes through the bounded worker pool in `thumb_worker` (sized to ~half the
//! available logical CPUs, capped at 4) — one job per worker thread, no
//! per-call blocking tasks. The command itself only queues the job and waits
//! on its result (never an OS thread), so thumbnail generation never freezes
//! the main thread and never bursts.
//!
//! Results: disk modes (limited/onExit) return the absolute cache path; memory
//! hits and neverCache mode (cache policy) return an in-memory data URI instead
//! — no asset scope is granted for memory results. NeverCache mode additionally
//! writes nothing to disk at all (the cache directory is not required).

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};

use tauri::Manager;

/// Process-wide worker, started lazily on first use. Tests construct their own
/// `Worker` instances (fresh channels and LRU) instead of using this global.
static WORKER: OnceLock<Arc<crate::thumb_worker::Worker>> = OnceLock::new();

fn worker() -> &'static Arc<crate::thumb_worker::Worker> {
    WORKER.get_or_init(crate::thumb_worker::Worker::new)
}

/// Ensures a thumbnail exists for `path` and returns it — either the absolute cache
/// path (disk modes) or an in-memory data URI (neverCache mode + memory hits, all modes).
///
/// The thumbnail is generated on first use and cached (LRU → disk); the cache is
/// keyed by the source path and modification time, so replaced images regenerate
/// automatically. In neverCache mode the thumbnail is generated in memory and
/// returned as a data URI — nothing touches disk.
#[tauri::command]
pub async fn ensure_thumbnail(
    app: tauri::AppHandle,
    path: String,
    epoch: Option<u64>,
) -> Result<crate::thumbnails::ThumbnailResult, String> {
    // Load the cache policy mode (cheap per-call read; a failure falls back to limited).
    let disk_write = !crate::commands::cache_never_cache();

    let source = PathBuf::from(&path);
    if !source.exists() {
        return Err(format!("image {} does not exist", source.display()));
    }

    // Disk modes require the cache directory (same error contract as before); neverCache needs none.
    let cache_dir = if disk_write {
        Some(dirs::cache_dir().ok_or_else(|| "no app cache directory found".to_string())?)
    } else {
        None
    };

    let outcome = worker()
        .ensure(source, cache_dir.clone(), disk_write, epoch.unwrap_or(0))
        .await?;
    match outcome {
        crate::thumb_worker::Outcome::File(p) => {
            // Grant asset-protocol access to the thumbnails directory so the frontend can
            // render the cached file (idempotent; disk modes only).
            if let Some(cache_dir) = cache_dir {
                let thumbs_dir = crate::thumbnails::thumbnails_dir(&cache_dir);
                let scope = app.asset_protocol_scope();
                let _ = scope.allow_directory(thumbs_dir, true);
            }
            Ok(crate::thumbnails::ThumbnailResult::file(p))
        }
        crate::thumb_worker::Outcome::DataUri(uri) => {
            Ok(crate::thumbnails::ThumbnailResult::memory(uri))
        }
    }
}
