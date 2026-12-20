//! Bounded thumbnail worker pool — a small number of threads, not per-call bursts.
//!
//! All thumbnail generation goes through a bounded pool of worker threads that
//! process jobs from one shared FIFO queue. Each decode is an independent,
//! CPU-bound unit of work (the `image` crate's thumbnail path is single-threaded
//! per image), so the pool scales near-linearly up to its cap while leaving most
//! of the machine free for the UI, other apps and disk/network I/O. The pool is
//! sized to ~half the available logical CPUs, never below one and capped at
//! [`MAX_WORKERS`] — a small machine gets one worker, a big one no more than
//! four (so concurrent decode memory and network-drive read bursts stay bounded).
//! An expert override via the `PICTRAIN_THUMB_WORKERS` environment variable is
//! honored as-is (benchmarks and debugging).
//!
//! Result flow (per `ensure`):
//! - LRU hit → in-memory data URI (no file access at all)
//! - Disk hit → cache path (exact-key `exists()` check, unchanged contract)
//! - Cold → decode + resize (in `thumbnails::generate_thumbnail`, full-size
//!   decode today; reduced-scale JPEG is a later phase) → LRU insert →
//!   atomic disk write (disk modes only) → path / data URI per mode.
//!
//! neverCache mode: LRU + in-memory data URI, no disk writes at all.
//! The pool threads are the single owner of the in-memory LRU — one instance,
//! shared behind a short-held mutex (the decode runs outside the lock). Commands
//! never touch it directly. A panicking job is caught and reported as an error —
//! one bad image must never kill the pool for everything else.
//!
//! Staleness: every `ensure` bumps a process-wide epoch watermark (the highest
//! epoch ever enqueued) before the job lands. A job whose epoch is older than
//! that watermark was superseded by a newer view — it is dropped at pop time
//! with an error reply, before any decode happens. Jobs already mid-decode
//! cannot be cancelled; that waste is bounded by the pool size and one image each.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
// The in-flight gauge is test-only (see `Queue`) — its type is imported only
// where the gauge exists.
#[cfg(test)]
use std::sync::atomic::AtomicUsize;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

/// Bound on the in-memory LRU. Thumbs are ~5–10 KB each, so this is roughly
/// ≤20 MB of memory per session (neverCache mode reuses it too).
const LRU_CAP: usize = 1024;

/// Absolute cap on the worker pool. Beyond it, concurrent decode memory (each
/// in-flight decode of a large photo peaks at ~70–100 MB) and bursts of reads
/// on network drives grow without bound — the pool is capped well below that.
const MAX_WORKERS: usize = 4;

/// Environment variable that overrides the auto-sized pool (benchmarks/debugging).
/// Honored as-is when it parses to a positive integer; anything else falls back
/// to the auto formula. Tests exercise `parse_workers`/`pick_worker_count`
/// directly instead of mutating the environment.
const WORKERS_ENV: &str = "PICTRAIN_THUMB_WORKERS";

/// Auto-sized pool: half of the available logical CPUs, at least one. Never
/// exceeds [`MAX_WORKERS`] — a 32-core workstation still gets four workers.
fn workers_for(logical: usize) -> usize {
    (logical / 2).clamp(1, MAX_WORKERS)
}

/// Parses a `PICTRAIN_THUMB_WORKERS` value — trimmed, must parse as a positive
/// integer. Anything else is rejected (falls back to the auto formula) so a
/// malformed override can never silently misconfigure the pool.
fn parse_workers(value: &str) -> Option<usize> {
    let n: usize = value.trim().parse().ok()?;
    (n >= 1).then_some(n)
}

/// The pool size `Worker::new` uses: the env override when set and valid,
/// otherwise half of the available logical CPUs (clamped to [1, MAX_WORKERS]).
fn pick_worker_count(env_value: Option<&str>, logical_cpus: usize) -> usize {
    env_value
        .and_then(parse_workers)
        .unwrap_or_else(|| workers_for(logical_cpus))
}

/// Current pool size: env override (explicit expert choice, honored as-is) or
/// the auto formula. `available_parallelism` failing is treated as a small
/// machine (two logical CPUs) — the pool falls back to one worker.
fn default_worker_count() -> usize {
    let env = std::env::var(WORKERS_ENV).ok();
    let logical = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(2);
    pick_worker_count(env.as_deref(), logical)
}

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
    /// view are dropped at pop time (they would just waste the pool). A value of
    /// 0 carries no freshness information and is never dropped by the watermark.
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

/// One shared FIFO queue drained by every worker thread (multi-consumer).
/// `std::sync::mpsc`'s receiver is not shareable across threads, so the queue
/// lives behind a mutex + condvar instead — jobs are moved out with `pop_front`
/// and parked workers wake on every push.
struct Queue {
    inner: Mutex<QueueInner>,
    /// Woken on every push (notify_all) and carries the shutdown signal. Each
    /// parked worker re-checks the queue after waking, so bursts of pushes
    /// wake exactly enough workers — no thundering herd beyond one per worker.
    non_empty: Condvar,
    /// Test-only in-flight gauge: jobs currently inside `process()` (one per
    /// busy worker thread) and its high-water mark — the scheduling-proof
    /// concurrency signal for `worker_processes_jobs_in_parallel`. Gated so
    /// production builds carry no trace of it.
    #[cfg(test)]
    in_flight: AtomicUsize,
    #[cfg(test)]
    in_flight_peak: AtomicUsize,
}

struct QueueInner {
    jobs: VecDeque<Job>,
    shutdown: bool,
}

impl Queue {
    fn new() -> Self {
        Self {
            inner: Mutex::new(QueueInner {
                jobs: VecDeque::new(),
                shutdown: false,
            }),
            non_empty: Condvar::new(),
            #[cfg(test)]
            in_flight: AtomicUsize::new(0),
            #[cfg(test)]
            in_flight_peak: AtomicUsize::new(0),
        }
    }
}

pub struct Worker {
    queue: Arc<Queue>,
    /// Highest epoch ever enqueued. Bumped in `ensure` before the job lands —
    /// workers read it at pop time to drop jobs that are already superseded.
    max_epoch: Arc<AtomicU64>,
}

impl Worker {
    /// Spawns the auto-sized pool. Panics if a thread cannot be spawned —
    /// that is a fatal environment failure, not something to recover from.
    pub fn new() -> Arc<Self> {
        Self::with_workers(default_worker_count())
    }

    /// Spawns a pool of exactly `workers` threads (at least one). The command
    /// layer uses [`Worker::new`]; tests use this to pin down the pool size
    /// deterministically. Panics if any thread cannot be spawned or the count is
    /// below one (a programmer error, not an environment failure).
    pub fn with_workers(workers: usize) -> Arc<Self> {
        assert!(workers >= 1, "worker count must be at least 1");
        let queue = Arc::new(Queue::new());
        // One LRU shared by every worker thread — never duplicated per thread,
        // or repeat reads would miss and the cap would be unenforced.
        let lru = Arc::new(Mutex::new(Lru::new(LRU_CAP)));
        let max_epoch = Arc::new(AtomicU64::new(0));
        for i in 0..workers {
            let q = queue.clone();
            let l = lru.clone();
            let epoch_counter = max_epoch.clone();
            thread::Builder::new()
                .name(format!("thumbnail-worker-{i}"))
                .spawn(move || run_worker(q, l, epoch_counter))
                .expect("cannot spawn thumbnail worker thread");
        }
        Arc::new(Worker { queue, max_epoch })
    }

    /// High-water mark of jobs that ran inside `process()` at the same time.
    /// The deterministic concurrency signal: a healthy pool of K workers
    /// reaches K when K jobs are queued (the gauge counts real executions,
    /// so CPU contention cannot collapse it the way a wall-clock measurement
    /// does). Test-only — compiled out of production builds.
    #[cfg(test)]
    fn peak_in_flight(&self) -> usize {
        self.queue.in_flight_peak.load(Ordering::Relaxed)
    }

    /// Queues a thumbnail job and awaits the result. Never blocks an OS thread
    /// on generation — only the async task waits, and jobs are processed by one
    /// of up to K workers in arrival order within their epoch. Jobs whose epoch
    /// is older than the watermark are dropped at pop time (error reply, no decode).
    pub async fn ensure(
        &self,
        path: PathBuf,
        cache_dir: Option<PathBuf>,
        disk_write: bool,
        epoch: u64,
    ) -> Result<Outcome, String> {
        // Bump the watermark BEFORE enqueueing so a worker can never pop this
        // job and see an older watermark than the freshness it promises. Epoch 0
        // (no freshness information) never bumps the watermark and is never dropped.
        if epoch > 0 {
            self.max_epoch.fetch_max(epoch, Ordering::Relaxed);
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        {
            let mut inner = self.queue.inner.lock().unwrap_or_else(|e| e.into_inner());
            inner.jobs.push_back(Job {
                path,
                cache_dir,
                disk_write,
                epoch,
                reply: tx,
            });
        }
        // Wake the pool — parked workers re-check the queue and each takes
        // jobs until it is empty. notify_all covers bursts of pushes; each
        // woken worker re-checks the queue, so idle workers sleep again.
        self.queue.non_empty.notify_all();
        rx.await
            .map_err(|_| "thumbnail worker is unavailable".to_string())?
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // Workers drain remaining jobs (in arrival order), then exit when the
        // queue is empty and shutdown is set. Parked workers are woken so they
        // can observe the flag without blocking forever.
        let mut inner = self.queue.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.shutdown = true;
        self.queue.non_empty.notify_all();
    }
}

/// Worker-thread main loop. Blocks on the queue until a job arrives; drops stale
/// jobs at pop time (before any decode happens); catches panics so one bad job
/// never kills the pool for everything else. Each thread processes jobs one at a
/// time — concurrency comes from the pool, not from splitting decodes.
fn run_worker(queue: Arc<Queue>, lru: Arc<Mutex<Lru>>, max_epoch: Arc<AtomicU64>) {
    loop {
        let job = {
            let mut inner = queue.inner.lock().unwrap_or_else(|e| e.into_inner());
            loop {
                if let Some(job) = inner.jobs.pop_front() {
                    break job;
                }
                if inner.shutdown {
                    return; // nothing left — pool is shutting down
                }
                let next = queue
                    .non_empty
                    .wait(inner)
                    .unwrap_or_else(|e| e.into_inner());
                inner = next;
            }
        };

        // Stale — a newer view supersedes it. Reply with an error so the
        // frontend's pending promise settles (no src is set). Epoch 0 carries no
        // freshness information and is never dropped by the watermark.
        if job.epoch > 0 && job.epoch < max_epoch.load(Ordering::Relaxed) {
            let _ = job.reply.send(Err(
                "thumbnail request was superseded by a newer one".to_string()
            ));
            continue;
        }

        // One poisoned job must not kill the pool for everyone else.
        let reply = job.reply;
        // Test-only in-flight gauge: bracket the execution so the peak
        // reflects real concurrent executions (the scheduling-proof
        // concurrency signal). Stale jobs were dropped above and never enter
        // here; the decrement runs on both the Ok and the panic-caught path.
        #[cfg(test)]
        {
            let now = queue.in_flight.fetch_add(1, Ordering::Relaxed) + 1;
            queue.in_flight_peak.fetch_max(now, Ordering::Relaxed);
        }
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            process(&job.path, job.cache_dir.as_deref(), job.disk_write, &lru)
        }));
        #[cfg(test)]
        {
            queue.in_flight.fetch_sub(1, Ordering::Relaxed);
        }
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

/// Processes one job: LRU → disk hit → cold generate → (disk write).
fn process(
    path: &Path,
    cache_dir: Option<&Path>,
    disk_write: bool,
    lru: &Mutex<Lru>,
) -> Result<Outcome, String> {
    if !path.exists() {
        return Err(format!("image {} does not exist", path.display()));
    }
    let mtime = crate::thumbnails::file_mtime_secs(path)?;
    let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let key = (canonical, mtime);

    // Memory hit — short lock hold, no file access at all. A poisoned lock is
    // recovered rather than failing every later job: a panicking worker never
    // corrupted the LRU (get/insert are atomic and panics happen outside).
    {
        let guard = lru.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(bytes) = guard.get(&key) {
            return Ok(Outcome::DataUri(crate::thumbnails::data_uri(&bytes)));
        }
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
    // nothing is written on failure, and the LRU is untouched. The decode runs
    // OUTSIDE the lock — this is what lets the pool overlap real work.
    let bytes = crate::thumbnails::generate_thumbnail(path)?;

    {
        let mut guard = lru.lock().unwrap_or_else(|e| e.into_inner());
        guard.insert(key, bytes.clone());
    }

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

    // -- sizing rule ---------------------------------------------------------

    #[test]
    fn workers_for_scales_with_logical_cpus() {
        assert_eq!(workers_for(1), 1, "one CPU → one worker");
        assert_eq!(workers_for(2), 1, "two CPUs → one worker");
        assert_eq!(workers_for(4), 2, "four CPUs → two workers");
        assert_eq!(workers_for(8), 4, "eight CPUs → four workers");
    }

    #[test]
    fn workers_for_caps_at_max() {
        assert_eq!(workers_for(16), MAX_WORKERS, "16 logical → capped");
        assert_eq!(workers_for(32), MAX_WORKERS, "32 logical → capped");
        assert_eq!(workers_for(64), MAX_WORKERS, "huge machine → capped");
    }

    #[test]
    fn parse_workers_accepts_positive_integers() {
        assert_eq!(parse_workers("4"), Some(4));
        assert_eq!(parse_workers(" 3 "), Some(3), "trims whitespace");
        assert_eq!(parse_workers("1"), Some(1));
    }

    #[test]
    fn parse_workers_rejects_garbage() {
        assert_eq!(parse_workers("0"), None, "zero would spawn nothing");
        assert_eq!(parse_workers("-1"), None);
        assert_eq!(parse_workers("abc"), None);
        assert_eq!(parse_workers(""), None);
        assert_eq!(parse_workers("4.5"), None);
    }

    #[test]
    fn pick_worker_count_prefers_valid_env_and_falls_back() {
        assert_eq!(
            pick_worker_count(Some("7"), 16),
            7,
            "env override wins (honored as-is)"
        );
        assert_eq!(
            pick_worker_count(Some("garbage"), 16),
            MAX_WORKERS,
            "bad env → auto formula"
        );
        assert_eq!(
            pick_worker_count(None, 16),
            MAX_WORKERS,
            "no env → auto formula"
        );
        assert_eq!(
            pick_worker_count(None, 4),
            2,
            "no env → auto formula (small machine)"
        );
    }

    // -- LRU ───────────────────────────────────────────────────────────────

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

    // -- Worker through the queue (smoke + stale-drop) ─────────────────────

    #[test]
    fn worker_process_through_channel() {
        let dir = make_temp_dir("worker-smoke");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let cache = dir.join("cache");
        let worker = Worker::new();
        let out = tauri::async_runtime::block_on(worker.ensure(src, Some(cache), true, 1))
            .expect("ensure through the queue should succeed");
        assert!(
            matches!(out, Outcome::File(_)),
            "expected File, got {out:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn worker_drops_stale_job_at_pop_time() {
        let dir = make_temp_dir("stale-drop");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let worker = Worker::with_workers(1);
        // Advance the watermark past this job's epoch — simulating a newer view
        // that was enqueued before this job could be popped. `ensure` bumps the
        // watermark to max(current, epoch) and keeps it there.
        worker.max_epoch.store(9, Ordering::Relaxed);
        let err = tauri::async_runtime::block_on(worker.ensure(src, None, false, 3))
            .expect_err("a job older than the watermark must be dropped with an error");
        assert!(
            err.contains("superseded"),
            "expected a supersession error, got: {err}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn worker_keeps_job_at_current_epoch() {
        let dir = make_temp_dir("keep-current");
        let src = dir.join("photo.png");
        make_png(&src, 1200, 900);
        let worker = Worker::with_workers(1);
        // The job's epoch equals the watermark — it is NOT stale and must decode.
        worker.max_epoch.store(9, Ordering::Relaxed);
        let out = tauri::async_runtime::block_on(worker.ensure(src, None, false, 9))
            .expect("a job at the current epoch must be processed");
        assert!(
            matches!(out, Outcome::DataUri(_)),
            "expected DataUri, got {out:?}"
        );
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn worker_processes_jobs_in_parallel() {
        // Two same-size images through a pool of two must execute inside
        // process() at the same time — asserted via the in-flight peak
        // counter, which is scheduling-proof: it counts real concurrent
        // executions, so CPU contention cannot collapse it the way a
        // wall-clock measurement does. The old ratio assertion (parallel
        // < 3/4 of serial) proved flaky on loaded CI runners — cargo test
        // runs ~200 other tests in parallel threads and time-slicing
        // shrinks the speedup (failed twice on 2026-12-20: 93 % and 80 %
        // of serial). Task-level timestamps do not help either: both tasks
        // start immediately and merely await, so their intervals overlap
        // even when the pool serializes.
        // The images are deliberately huge so each job runs for seconds: a
        // woken-but-unscheduled worker cannot then be starved out of the
        // whole other job's execution window — the only way the peak could
        // miss 2 on a healthy pool.
        let dir = make_temp_dir("parallel");
        let srcs: Vec<PathBuf> = (0..2)
            .map(|i| {
                let p = dir.join(format!("img{i}.png"));
                make_png(&p, 4800, 3600);
                p
            })
            .collect();

        let w = Worker::with_workers(2);
        let h1 = {
            let w = w.clone();
            let src = srcs[0].clone();
            tauri::async_runtime::spawn(async move { w.ensure(src, None, false, 0).await })
        };
        let h2 = {
            let w = w.clone();
            let src = srcs[1].clone();
            tauri::async_runtime::spawn(async move { w.ensure(src, None, false, 0).await })
        };
        let (r1, r2) = tauri::async_runtime::block_on(async move { (h1.await, h2.await) });

        r1.expect("first ensure task should not panic")
            .expect("ensure 1 failed");
        r2.expect("second ensure task should not panic")
            .expect("ensure 2 failed");
        assert_eq!(
            w.peak_in_flight(),
            2,
            "both jobs must run inside the pool concurrently (in-flight peak)"
        );
        fs::remove_dir_all(&dir).ok();
    }

    // -- process() ────────────────────────────────────────────────---------

    fn make_lru() -> Mutex<Lru> {
        Mutex::new(Lru::new(LRU_CAP))
    }

    #[test]
    fn process_cold_generate_returns_path_and_inserts_lru() {
        let dir = make_temp_dir("cold");
        let src = dir.join("big.png");
        make_png(&src, 2000, 1500);
        let cache = dir.join("cache");
        let lru = make_lru();

        let out =
            process(&src, Some(cache.as_path()), true, &lru).expect("cold generate should succeed");
        let Outcome::File(path) = out else {
            panic!("expected File, got {out:?}")
        };
        assert!(path.exists(), "cache file must exist after cold generate");
        assert!(
            path.starts_with(cache.join("pictrain/thumbnails")),
            "path must live under the cache dir: {path:?}"
        );
        // A second call is served from the LRU (data URI, no file read).
        let out2 =
            process(&src, Some(cache.as_path()), true, &lru).expect("second call should succeed");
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
        let lru = make_lru();

        let first =
            process(&src, Some(cache.as_path()), true, &lru).expect("first call should succeed");
        let Outcome::File(path) = first else { panic!() };
        // Delete the cache file — a memory hit must not care.
        fs::remove_file(&path).expect("cache file removed");
        assert!(!path.exists());
        let second =
            process(&src, Some(cache.as_path()), true, &lru).expect("second call should succeed");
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
        let lru = make_lru();

        let out =
            process(&src, Some(cache.as_path()), true, &lru).expect("disk hit should succeed");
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
        let lru = make_lru();

        let out = process(&src, Some(cache.as_path()), false, &lru)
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
        let lru = make_lru();

        let first = process(&src, None, false, &lru).expect("first should succeed");
        let Outcome::DataUri(_) = first else { panic!() };
        let second = process(&src, None, false, &lru).expect("second should succeed");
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
        let lru = make_lru();
        let err = process(&src, None, false, &lru).unwrap_err();
        assert!(err.contains("does not exist"), "unexpected error: {err}");
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn process_errors_on_unsupported_source() {
        let dir = make_temp_dir("unsupported");
        let src = dir.join("notes.txt");
        fs::write(&src, b"not an image").expect("file");
        let lru = make_lru();
        let err = process(&src, None, false, &lru).unwrap_err();
        assert!(!err.is_empty());
        fs::remove_dir_all(&dir).ok();
    }
}
