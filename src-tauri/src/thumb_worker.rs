//! Serial thumbnail worker — one thread, bounded in-flight work.
//!
//! All thumbnail generation goes through a single worker thread that processes
//! jobs one at a time (the Gwenview model: no per-call `spawn_blocking`, no
//! concurrent decode bursts). The queue is naturally small — the strip only
//! requests visible+near items, and a same-path request already in flight or
//! cached is a cheap no-op at pop time, never a re-decode.
//!
//! Result flow (per `ensure`):
//! - LRU hit → in-memory data URI (no file access at all)
//! - Disk hit → cache path (exact-key `exists()` check, unchanged contract)
//! - Cold → decode + resize (in `thumbnails::generate_thumbnail`, full-size
//!   decode today; reduced-scale JPEG is a later phase) → LRU insert →
//!   atomic disk write (disk modes only) → path / data URI per mode.
//!
//! neverCache mode: LRU + in-memory data URI, no disk writes at all.
//! The worker is the single owner of the in-memory LRU; commands never touch
//! it directly. A panicking job is caught and reported as an error — one bad
//! image must never kill the serial worker for everything else.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Arc;
use std::thread;

/// Bound on the in-memory LRU. Thumbs are ~5–10 KB each, so this is roughly
/// ≤20 MB of memory per session (neverCache mode reuses it too).
const LRU_CAP: usize = 1024;

/// Outcome of a successful ensure — either the cached file path (disk modes)
/// or an in-memory data URI (neverCache mode + memory hits, all modes).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    File(PathBuf),
    DataUri(String),
}

/// A single thumbnail request sent from the command layer. `cache_dir` is only
/// required for disk-write jobs (neverCache passes `None`); the command layer
/// validates it before sending. The reply is delivered through a oneshot so the
/// async command task waits without holding any OS thread.
pub struct Job {
    pub path: PathBuf,
    pub cache_dir: Option<PathBuf>,
    pub disk_write: bool,
    /// Strip epoch at request time — higher epochs supersede older ones. The
    /// strip bumps this on every window change, so requests sent for a stale
    /// view are dropped at pop time (they would just waste the serial worker).
    pub epoch: u64,
    reply: tokio::sync::oneshot::Sender<Result<Outcome, String>>,
}

/// Bounded LRU keyed by (canonical path, mtime) — replacing an image with a
/// new one changes the key, so stale entries are simply never hit again.
struct Lru {
    map: HashMap<(PathBuf, u64), Vec<u8>>,
    /// Insertion order (oldest first) for bounded eviction. Every live key is
    /// present exactly once in `order` (inserts push new keys; refreshes don't).
    order: VecDeque<(PathBuf, u64)>,
    cap: usize,
}

impl Lru {
    fn new(cap: usize) -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
            cap,
        }
    }

    fn get(&self, key: &(PathBuf, u64)) -> Option<Vec<u8>> {
        self.map.get(key).cloned()
    }

    /// Inserts or refreshes the entry. Evicts oldest-inserted entries until
    /// there is room, then pushes the key exactly once.
    fn insert(&mut self, key: (PathBuf, u64), bytes: Vec<u8>) {
        // Clone for the order queue — used only on a fresh insert (a refresh returns early).
        let order_key = key.clone();
        if let std::collections::hash_map::Entry::Occupied(mut entry) = self.map.entry(key) {
            // Same entry re-generated — replace bytes, keep position. No duplicate push.
            entry.insert(bytes);
            return;
        }
        while self.map.len() >= self.cap {
            let Some(old) = self.order.pop_front() else {
                break;
            };
            self.map.remove(&old); // invariant: every deque entry is live (exactly once)
        }
        self.order.push_back(order_key.clone());
        self.map.insert(order_key, bytes);
    }
}

/// Drains everything currently in the channel into `pending`, then partitions it.
/// The caller must have at least one job pending before calling (the blocking
/// `recv()` above does that). Pulled out so the drain+drop behavior is unit-testable
/// without a running worker thread.
fn drain_and_partition(
    pending: &mut std::collections::VecDeque<Job>,
    rx: &Receiver<Job>,
) -> (std::collections::VecDeque<Job>, Vec<Job>) {
    while let Ok(job) = rx.try_recv() {
        pending.push_back(job);
    }
    partition_batch(std::mem::take(pending))
}

/// Splits a pending batch into jobs to keep (newest epoch — arrival order within
/// their epoch) and stale ones (older epochs, superseded by a newer view).
/// A batch of one job keeps it: nothing is stale without a fresher context.
fn partition_batch(
    pending: std::collections::VecDeque<Job>,
) -> (std::collections::VecDeque<Job>, Vec<Job>) {
    let max_epoch = pending.iter().map(|j| j.epoch).max().unwrap_or(0);
    let mut keep = std::collections::VecDeque::new();
    let mut stale = Vec::new();
    for job in pending {
        if job.epoch >= max_epoch {
            keep.push_back(job);
        } else {
            stale.push(job);
        }
    }
    (keep, stale)
}

pub struct Worker {
    tx: Sender<Job>,
}

impl Worker {
    /// Spawns the worker thread. Panics if the thread cannot be spawned —
    /// that is a fatal environment failure, not something to recover from.
    pub fn new() -> Arc<Self> {
        let (tx, rx) = channel::<Job>();
        thread::Builder::new()
            .name("thumbnail-worker".to_string())
            .spawn(move || Self::run(rx))
            .expect("cannot spawn thumbnail worker thread");
        Arc::new(Worker { tx })
    }

    /// Queues a thumbnail job and awaits the result. Never blocks an OS thread
    /// on generation — only the async task waits, and jobs are processed one
    /// at a time in arrival order.
    pub async fn ensure(
        &self,
        path: PathBuf,
        cache_dir: Option<PathBuf>,
        disk_write: bool,
        epoch: u64,
    ) -> Result<Outcome, String> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.tx
            .send(Job {
                path,
                cache_dir,
                disk_write,
                epoch,
                reply: tx,
            })
            .map_err(|_| "thumbnail worker is unavailable".to_string())?;
        rx.await
            .map_err(|_| "thumbnail worker is unavailable".to_string())?
    }

    fn run(rx: Receiver<Job>) {
        let mut lru = Lru::new(LRU_CAP);
        // Bounded batch: everything currently queued plus anything that arrives
        // while we process. Stale jobs (older epochs than the freshest in the
        // batch) are dropped with an error reply — a fast fling must never burn
        // the serial worker on views the user has already left. Jobs are kept in
        // arrival order within their epoch, so visible items still go first.
        let mut pending: std::collections::VecDeque<Job> = std::collections::VecDeque::new();
        loop {
            // Ensure we have at least one job — block only when the queue is empty.
            if pending.is_empty() {
                match rx.recv() {
                    Ok(job) => pending.push_back(job),
                    Err(_) => break, // channel closed — shutdown
                }
            }
            // ALWAYS drain what else is queued — fresh jobs may have arrived while
            // we were decoding, and the partition below only drops stale jobs when
            // they are mixed with fresh ones. Draining one job at a time would
            // process stale requests first, which is exactly the bug this exists to fix.
            let (keep, stale) = drain_and_partition(&mut pending, &rx);
            for job in stale {
                // Stale — a newer view supersedes it. Reply with an error so
                // the frontend's pending promise settles (no src is set).
                let _ = job.reply.send(Err(
                    "thumbnail request was superseded by a newer one".to_string()
                ));
            }
            pending = keep;
            // Process the next job in this batch (arrival order within its epoch).
            let Some(job) = pending.pop_front() else {
                continue;
            };
            // One poisoned job must not kill the serial worker for everyone else.
            let reply = job.reply;
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                process(
                    &job.path,
                    job.cache_dir.as_deref(),
                    job.disk_write,
                    &mut lru,
                )
            }));
            let outcome = match result {
                Ok(r) => r,
                Err(_) => {
                    eprintln!("thumbnail worker: job panicked; continuing with the queue");
                    Err("thumbnail generation failed (worker panic)".to_string())
                }
            };
            let _ = reply.send(outcome); // ignore send errors (frontend may have gone away)
        }
    }
}

/// Processes one job: LRU → disk hit → cold generate → (disk write).
fn process(
    path: &Path,
    cache_dir: Option<&Path>,
    disk_write: bool,
    lru: &mut Lru,
) -> Result<Outcome, String> {
    if !path.exists() {
        return Err(format!("image {} does not exist", path.display()));
    }
    let mtime = crate::thumbnails::file_mtime_secs(path)?;
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let key = (canonical, mtime);

    // Memory hit — no file access at all.
    if let Some(bytes) = lru.get(&key) {
        return Ok(Outcome::DataUri(crate::thumbnails::data_uri(&bytes)));
    }

    // Disk hit — exact-key exists() check (unchanged contract), no read.
    if disk_write {
        let cache_dir = cache_dir.ok_or_else(|| "no app cache directory found".to_string())?;
        let out = crate::thumbnails::cache_path(cache_dir, path, mtime);
        if out.exists() {
            return Ok(Outcome::File(out));
        }
    }

    // Cold — decode + resize (in-memory bytes). Failures bubble up to the caller;
    // nothing is written on failure, and the LRU is untouched.
    let bytes = crate::thumbnails::generate_thumbnail(path)?;
    lru.insert(key, bytes.clone());

    if disk_write {
        let cache_dir = cache_dir.ok_or_else(|| "no app cache directory found".to_string())?;
        let out = crate::thumbnails::cache_path(cache_dir, path, mtime);
        if let Err(e) = crate::thumbnails::write_cache_file(&bytes, &out) {
            // Keep the LRU entry — a later request serves from memory even if
            // this write failed; the error still surfaces to the caller.
            return Err(format!("cannot write thumbnail: {e}"));
        }
        Ok(Outcome::File(out))
    } else {
        // neverCache mode — memory only, nothing touches disk.
        Ok(Outcome::DataUri(crate::thumbnails::data_uri(&bytes)))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-worker-test-{tag}-{}-{}",
            std::process::id(),
            nanos_now()
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    fn nanos_now() -> u128 {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    }

    fn make_png(path: &Path, w: u32, h: u32) {
        let img = image::DynamicImage::new_rgb8(w, h);
        img.save(path).expect("PNG should be written");
    }

    // -- LRU -------------------------------------------------------------

    #[test]
    fn lru_insert_and_get() {
        let mut lru = Lru::new(4);
        let key = (PathBuf::from("/a.png"), 1u64);
        assert!(lru.get(&key).is_none());
        lru.insert(key.clone(), b"bytes".to_vec());
        assert_eq!(lru.get(&key), Some(b"bytes".to_vec()));
    }

    #[test]
    fn lru_evicts_oldest_when_full() {
        let mut lru = Lru::new(2);
        // Insert three keys — the oldest (first) must be evicted.
        for i in 0..3u64 {
            let key = (PathBuf::from(format!("/{i}.png")), i);
            lru.insert(key.clone(), vec![i as u8]);
        }
        assert_eq!(lru.map.len(), 2, "cap must be respected");
        assert!(
            !lru.map.contains_key(&(PathBuf::from("/0.png"), 0u64)),
            "oldest entry must be evicted"
        );
        assert_eq!(lru.get(&(PathBuf::from("/1.png"), 1u64)), Some(vec![1]));
        assert_eq!(lru.get(&(PathBuf::from("/2.png"), 2u64)), Some(vec![2]));
    }

    #[test]
    fn lru_treats_same_path_with_different_mtime_as_distinct() {
        let mut lru = Lru::new(4);
        let old_key = (PathBuf::from("/a.png"), 1u64);
        let new_key = (PathBuf::from("/a.png"), 2u64);
        lru.insert(old_key.clone(), b"old".to_vec());
        assert!(
            lru.get(&new_key).is_none(),
            "different mtime must be a different entry"
        );
        assert_eq!(lru.get(&old_key), Some(b"old".to_vec()));
    }

    // -- partition_batch() — stale-drop logic ──────────────────────────────

    #[test]
    fn partition_keeps_only_newest_epoch() {
        let mut pending = std::collections::VecDeque::new();
        // Build jobs with fake oneshot replies (we never send them here — the
        // partition is a pure split).
        for epoch in [1u64, 3, 2, 3] {
            let (tx, _rx) = tokio::sync::oneshot::channel();
            pending.push_back(Job {
                path: PathBuf::from(format!("/{epoch}.png")),
                cache_dir: None,
                disk_write: false,
                epoch,
                reply: tx,
            });
        }
        let (keep, stale) = partition_batch(pending);
        assert_eq!(keep.len(), 2, "only newest-epoch jobs survive");
        assert!(
            keep.iter().all(|j| j.epoch == 3),
            "kept jobs must be the freshest"
        );
        assert_eq!(stale.len(), 2, "older-epoch jobs are dropped");
        assert!(
            stale.iter().all(|j| j.epoch < 3),
            "dropped jobs must be older"
        );
    }

    #[test]
    fn partition_keeps_everything_when_one_epoch() {
        let mut pending = std::collections::VecDeque::new();
        for epoch in [7u64, 7] {
            let (tx, _rx) = tokio::sync::oneshot::channel();
            pending.push_back(Job {
                path: PathBuf::from(format!("/{epoch}.png")),
                cache_dir: None,
                disk_write: false,
                epoch,
                reply: tx,
            });
        }
        let (keep, stale) = partition_batch(pending);
        assert_eq!(keep.len(), 2, "one epoch — nothing is stale");
        assert!(stale.is_empty(), "no stale jobs in a single-epoch batch");
    }

    #[test]
    fn partition_handles_empty_batch() {
        let (keep, stale) = partition_batch(std::collections::VecDeque::new());
        assert!(keep.is_empty() && stale.is_empty());
    }

    // -- drain_and_partition() — the queue-drain fix, deterministically ──────

    fn make_job(path: &str, epoch: u64) -> Job {
        let (tx, _rx) = tokio::sync::oneshot::channel();
        Job {
            path: PathBuf::from(path),
            cache_dir: None,
            disk_write: false,
            epoch,
            reply: tx,
        }
    }

    #[test]
    fn drain_and_partition_drops_stale_jobs_mixed_with_fresh_ones() {
        // Send stale (epoch 1) and fresh (epoch 2) jobs through a real channel,
        // exactly the way the commands do — then run the same drain+partition
        // logic the worker uses. The fresh job must survive; the stale one is dropped.
        let (tx, rx) = channel::<Job>();
        tx.send(make_job("/stale-1.png", 1))
            .expect("send stale job");
        tx.send(make_job("/stale-2.png", 1))
            .expect("send stale job 2");
        tx.send(make_job("/fresh-1.png", 2))
            .expect("send fresh job");
        tx.send(make_job("/fresh-2.png", 2))
            .expect("send fresh job 2");

        let mut pending = std::collections::VecDeque::new();
        let (keep, stale) = drain_and_partition(&mut pending, &rx);
        assert_eq!(keep.len(), 2, "fresh-epoch jobs must survive");
        assert_eq!(stale.len(), 2, "stale-epoch jobs must be dropped");
        assert!(
            keep.iter().all(|j| j.epoch == 2),
            "kept jobs must be the freshest"
        );
        assert!(
            stale.iter().all(|j| j.epoch == 1),
            "dropped jobs must be the stale ones"
        );
        // The pending vector after draining holds only the fresh jobs — i.e.
        // a worker would process them first, with no stale work in between.
        assert!(pending.is_empty(), "drain must consume the whole channel");
    }

    // -- Worker through the channel (smoke test) ────────────────────────────

    #[test]
    fn worker_process_through_channel() {
        let dir = make_temp_dir("worker-smoke");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let cache = dir.join("cache");
        let worker = Worker::new();
        let out = tauri::async_runtime::block_on(worker.ensure(src, Some(cache), true, 1))
            .expect("ensure through the channel should succeed");
        assert!(
            matches!(out, Outcome::File(_)),
            "expected File, got {out:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    // -- process() ---------------------------------------------------------

    #[test]
    fn process_cold_generate_returns_path_and_inserts_lru() {
        let dir = make_temp_dir("cold");
        let src = dir.join("big.png");
        make_png(&src, 2000, 1500);
        let cache = dir.join("cache");
        let mut lru = Lru::new(LRU_CAP);

        let out = process(&src, Some(cache.as_path()), true, &mut lru)
            .expect("cold generate should succeed");
        let Outcome::File(path) = out else {
            panic!("expected File, got {out:?}")
        };
        assert!(path.exists(), "cache file must exist after cold generate");
        assert!(
            path.starts_with(cache.join("pictrain/thumbnails")),
            "path must live under the cache dir: {path:?}"
        );
        // A second call is served from the LRU (data URI, no file read).
        let out2 = process(&src, Some(cache.as_path()), true, &mut lru)
            .expect("second call should succeed");
        let Outcome::DataUri(uri) = out2 else {
            panic!("expected DataUri, got {out2:?}")
        };
        assert!(
            uri.starts_with("data:image/jpeg;base64,"),
            "memory result must be a data URI: {uri}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_lru_hit_serves_without_disk() {
        let dir = make_temp_dir("lru-only");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let cache = dir.join("cache");
        let mut lru = Lru::new(LRU_CAP);

        let first = process(&src, Some(cache.as_path()), true, &mut lru)
            .expect("first call should succeed");
        let Outcome::File(path) = first else { panic!() };
        // Delete the cache file — a memory hit must not care.
        fs::remove_file(&path).expect("cache file removed");
        assert!(!path.exists());
        let second = process(&src, Some(cache.as_path()), true, &mut lru)
            .expect("second call should succeed");
        assert!(
            matches!(second, Outcome::DataUri(_)),
            "LRU hit must serve from memory: {second:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_disk_hit_returns_path_without_regenerating() {
        let dir = make_temp_dir("disk-hit");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let cache = dir.join("cache");
        let thumbs = cache.join("pictrain/thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        // Pre-write a valid cache file at the exact expected path.
        let mtime = crate::thumbnails::file_mtime_secs(&src).expect("mtime");
        let expected = crate::thumbnails::cache_path(&cache, &src, mtime);
        fs::write(&expected, b"dummy-cache-file").expect("write dummy cache");
        let mut lru = Lru::new(LRU_CAP);

        let out =
            process(&src, Some(cache.as_path()), true, &mut lru).expect("disk hit should succeed");
        let Outcome::File(path) = out else {
            panic!("expected File, got {out:?}")
        };
        assert_eq!(path, expected, "expected the pre-written cache file");
        assert_eq!(
            fs::read(&path).unwrap(),
            b"dummy-cache-file",
            "the dummy file must not be overwritten"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_never_cache_mode_writes_nothing() {
        let dir = make_temp_dir("never-cache");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let cache = dir.join("cache"); // intentionally not created — must never be needed
        let mut lru = Lru::new(LRU_CAP);

        let out = process(&src, Some(cache.as_path()), false, &mut lru)
            .expect("neverCache generate should succeed");
        let Outcome::DataUri(uri) = out else {
            panic!("expected DataUri, got {out:?}")
        };
        assert!(uri.starts_with("data:image/jpeg;base64,"));
        assert!(
            !cache.exists(),
            "neverCache mode must not create the cache dir: {cache:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_never_cache_lru_hit_serves_data_uri() {
        let dir = make_temp_dir("never-lru");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let mut lru = Lru::new(LRU_CAP);

        let first = process(&src, None, false, &mut lru).expect("first should succeed");
        let Outcome::DataUri(_) = first else { panic!() };
        let second = process(&src, None, false, &mut lru).expect("second should succeed");
        let Outcome::DataUri(uri) = second else {
            panic!()
        };
        assert!(uri.starts_with("data:image/jpeg;base64,"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_errors_on_missing_file() {
        let dir = make_temp_dir("missing");
        let src = dir.join("nope.png");
        let mut lru = Lru::new(LRU_CAP);
        let err = process(&src, None, false, &mut lru).unwrap_err();
        assert!(err.contains("does not exist"), "unexpected error: {err}");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_errors_on_unsupported_source() {
        let dir = make_temp_dir("unsupported");
        let src = dir.join("notes.txt");
        fs::write(&src, b"not an image").expect("file");
        let mut lru = Lru::new(LRU_CAP);
        let err = process(&src, None, false, &mut lru).unwrap_err();
        assert!(!err.is_empty());
        fs::remove_dir_all(&dir).ok();
    }
}
