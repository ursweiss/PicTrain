//! Cache cleanup policy logic: folder statistics, size/age sweeps and clearing.
//!
//! Pure file-system operations over the thumbnail/preview cache folders — no
//! Tauri types. The commands (`get_cache_info`, `clear_cache`,
//! `cleanup_cache`) and the startup sweep in `lib.rs` use these; the exit-time
//! clear reuses [`clear_folder`] too. Everything here is best-effort: a file
//! that cannot be stat'ed or removed is skipped (or treated as expired)
//! rather than aborting the sweep.
//!
//! Keep-list: a caller may pass cache-file name prefixes for images currently
//! on screen — files whose names start with a kept prefix are never evicted,
//! so the viewer's current images survive a cleanup.

use std::path::{Path, PathBuf};

/// Statistics for one cache folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderCacheInfo {
    /// Total bytes in the folder.
    pub bytes: u64,
    /// Number of files in the folder.
    pub files: u64,
}

/// Result of a sweep or clear operation.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupOutcome {
    /// Bytes removed.
    pub removed_bytes: u64,
    /// Files removed.
    pub removed_files: u64,
}

impl CleanupOutcome {
    /// Adds the other outcome's removals to this one.
    fn add(&mut self, other: CleanupOutcome) {
        self.removed_bytes += other.removed_bytes;
        self.removed_files += other.removed_files;
    }
}

/// A regular file's identity in a cache folder (flat scan).
#[derive(Debug, Clone, PartialEq, Eq)]
struct CacheEntry {
    path: PathBuf,
    size_bytes: u64,
    /// Modification time in whole seconds since the Unix epoch. `None` when it
    /// cannot be read (treated as expired by the sweep).
    mtime_secs: Option<u64>,
}

/// Computes cache-file name prefixes for the kept source images. Files whose
/// names start with a kept prefix are never evicted by a sweep or clear.
pub fn keep_prefixes(sources: &[String]) -> Vec<String> {
    sources
        .iter()
        .map(|s| format!("{:016x}-", crate::thumbnails::path_hash(Path::new(s))))
        .collect()
}

/// Returns true when the file's name starts with one of the kept prefixes.
fn is_kept(entry: &CacheEntry, keep_prefixes: &[String]) -> bool {
    let Some(name) = entry.path.file_name() else {
        return false;
    };
    let name = name.to_string_lossy();
    keep_prefixes.iter().any(|p| name.starts_with(p))
}

/// Reads the regular files in `dir` (flat — subfolders are ignored). A missing
/// or unreadable directory yields an empty list, like the rest of this codebase.
fn collect_entries(dir: &Path) -> Vec<CacheEntry> {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut entries = Vec::new();
    for entry in rd.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue; // skip subfolders and anything that is not a regular file
        }
        let path = entry.path();
        let size_bytes = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
        let mtime_secs = crate::thumbnails::file_mtime_secs(&path).ok();
        entries.push(CacheEntry {
            path,
            size_bytes,
            mtime_secs,
        });
    }
    entries
}

/// Returns the statistics for `dir` (flat scan; missing dir → zero info).
pub fn folder_info(dir: &Path) -> FolderCacheInfo {
    let entries = collect_entries(dir);
    FolderCacheInfo {
        bytes: entries.iter().map(|e| e.size_bytes).sum(),
        files: entries.len() as u64,
    }
}

/// Removes a file best-effort. Returns the bytes freed when removal succeeds,
/// `None` otherwise (the file is kept).
fn remove_file(entry: &CacheEntry) -> Option<u64> {
    std::fs::remove_file(&entry.path).ok()?;
    Some(entry.size_bytes)
}

/// Evicts files in `dir` per the folder policy: first removes every entry older
/// than `max_age_hours` (unreadable mtime = expired), then evicts the oldest
/// entries first until the folder is under `max_size_bytes`. Kept files are
/// never evicted (they are on screen). Only files that are actually removed count towards the outcome —
/// a failure keeps the file.
pub fn sweep_folder(
    dir: &Path,
    policy: &crate::settings::FolderCachePolicy,
    keep_prefixes: &[String],
) -> CleanupOutcome {
    let mut entries = collect_entries(dir);
    if entries.is_empty() {
        return CleanupOutcome::default();
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut outcome = CleanupOutcome::default();

    // Age pass — expired entries are removed unless kept. Unreadable mtime = expired.
    if let Some(max_age_hours) = policy.max_age_hours {
        let max_age_secs = max_age_hours.saturating_mul(3600);
        let mut kept = Vec::new();
        for entry in entries.drain(..) {
            if is_kept(&entry, keep_prefixes) {
                kept.push(entry);
                continue;
            }
            let expired = match entry.mtime_secs {
                Some(mtime) => now.saturating_sub(mtime) > max_age_secs,
                None => true, // unreadable mtime — treat as expired
            };
            if expired {
                if let Some(bytes) = remove_file(&entry) {
                    outcome.removed_bytes += bytes;
                    outcome.removed_files += 1;
                }
            } else {
                kept.push(entry);
            }
        }
        entries = kept;
    }

    // Size pass — evict oldest (non-kept) first until under budget. Kept files
    // count toward the total; when only kept files remain, eviction stops.
    if let Some(max_size_bytes) = policy.max_size_bytes {
        let mut total: u64 = entries.iter().map(|e| e.size_bytes).sum();
        if total > max_size_bytes {
            let mut order: Vec<usize> = (0..entries.len())
                .filter(|&i| !is_kept(&entries[i], keep_prefixes))
                .collect();
            order.sort_by(|&a, &b| {
                let ma = entries[a].mtime_secs.unwrap_or(0);
                let mb = entries[b].mtime_secs.unwrap_or(0);
                ma.cmp(&mb)
            });
            for i in order {
                if total <= max_size_bytes {
                    break;
                }
                let entry = &entries[i];
                if let Some(bytes) = remove_file(entry) {
                    total -= bytes;
                    outcome.removed_bytes += bytes;
                    outcome.removed_files += 1;
                } else {
                    // Removal failed — keep the file and stop evicting; the folder
                    // cannot be shrunk past this entry.
                    break;
                }
            }
        }
    }

    outcome
}

/// Deletes every regular file in `dir` (the folder itself is kept), except files
/// whose names start with a kept prefix. A missing directory yields a zero outcome — there is nothing to clear. Only files that are actually removed count towards the outcome.
pub fn clear_folder(dir: &Path, keep_prefixes: &[String]) -> CleanupOutcome {
    let mut outcome = CleanupOutcome::default();
    for entry in collect_entries(dir) {
        if is_kept(&entry, keep_prefixes) {
            continue; // never delete a file that is on screen
        }
        if let Some(bytes) = remove_file(&entry) {
            outcome.removed_bytes += bytes;
            outcome.removed_files += 1;
        }
    }
    outcome
}

/// Applies `policy` to both cache folders. In modes that use limits (limited,
/// onExit) each folder is swept with its own policy; in neverCache mode both
/// folders are cleared (keeping on-screen files).
pub fn apply_policy(
    thumbnails: &Path,
    previews: &Path,
    policy: &crate::settings::CachePolicy,
    keep_prefixes: &[String],
) -> CleanupOutcome {
    let mut outcome = CleanupOutcome::default();
    if policy.uses_limits() {
        let thumbs = sweep_folder(thumbnails, &policy.thumbnails, keep_prefixes);
        let prevs = sweep_folder(previews, &policy.previews, keep_prefixes);
        outcome.add(thumbs);
        outcome.add(prevs);
    } else {
        let thumbs = clear_folder(thumbnails, keep_prefixes);
        let prevs = clear_folder(previews, keep_prefixes);
        outcome.add(thumbs);
        outcome.add(prevs);
    }
    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{Duration, SystemTime};

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-cachepolicy-test-{tag}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    /// Writes `size` bytes of data and backdates the file to `age_secs` in the past.
    fn make_file(dir: &Path, name: &str, size: u64, age_secs: u64) -> PathBuf {
        let path = dir.join(name);
        fs::write(&path, vec![0u8; size as usize]).expect("file should be written");
        // Backdate the mtime so age comparisons are deterministic.
        let past = SystemTime::now() - Duration::from_secs(age_secs);
        let file = fs::File::options()
            .write(true)
            .open(&path)
            .expect("file should be opened for backdating");
        file.set_modified(past).expect("mtime should be settable");
        path
    }

    #[test]
    fn folder_info_sums_files_and_ignores_directories() {
        let dir = make_temp_dir("info");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        make_file(&thumbs, "a.jpg", 100, 0);
        make_file(&thumbs, "b.jpg", 250, 0);
        fs::create_dir_all(thumbs.join("nested")).expect("mkdir nested"); // must be ignored

        let info = folder_info(&thumbs);
        assert_eq!(info.bytes, 350);
        assert_eq!(info.files, 2);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn folder_info_missing_dir_is_zero() {
        let info = folder_info(Path::new("/definitely/missing/dir"));
        assert_eq!(info.bytes, 0);
        assert_eq!(info.files, 0);
    }

    #[test]
    fn sweep_removes_entries_older_than_the_age_limit() {
        let dir = make_temp_dir("age");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        // 7 days old vs fresh — a 1-day limit evicts the old one only.
        let stale = make_file(&thumbs, "stale.jpg", 10, 7 * 24 * 3600);
        let fresh = make_file(&thumbs, "fresh.jpg", 10, 0);

        let policy = crate::settings::FolderCachePolicy {
            max_age_hours: Some(24),
            max_size_bytes: None,
        };
        let outcome = sweep_folder(&thumbs, &policy, &[]);

        assert!(
            outcome.removed_files >= 1,
            "expected the stale file to be removed"
        );
        assert!(!stale.exists(), "stale file must be gone");
        assert!(fresh.exists(), "fresh file must survive the age limit");

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sweep_evicts_oldest_first_until_under_size_limit() {
        let dir = make_temp_dir("size");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        // Three files of 100 bytes, each a day apart: the budget is 250.
        let oldest = make_file(&thumbs, "oldest.jpg", 100, 3 * 24 * 3600);
        let middle = make_file(&thumbs, "middle.jpg", 100, 2 * 24 * 3600);
        let newest = make_file(&thumbs, "newest.jpg", 100, 0);

        let policy = crate::settings::FolderCachePolicy {
            max_age_hours: None,
            max_size_bytes: Some(250),
        };
        let outcome = sweep_folder(&thumbs, &policy, &[]);

        assert!(
            outcome.removed_files >= 1,
            "expected at least one file to be evicted"
        );
        assert!(!oldest.exists(), "the oldest file must be evicted first");
        assert!(newest.exists(), "the newest file must survive");
        assert!(
            middle.exists(),
            "the middle file must survive (only the oldest is evicted)"
        );
        let remaining: u64 = folder_info(&thumbs).bytes;
        assert!(
            remaining <= 250,
            "folder must be under the size budget (got {remaining})"
        );

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sweep_never_deletes_files_under_both_limits() {
        let dir = make_temp_dir("under-limits");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        let a = make_file(&thumbs, "a.jpg", 100, 0);
        let b = make_file(&thumbs, "b.jpg", 100, 0);

        let policy = crate::settings::FolderCachePolicy {
            max_age_hours: Some(168),
            max_size_bytes: Some(1024 * 1024),
        };
        let outcome = sweep_folder(&thumbs, &policy, &[]);

        assert_eq!(outcome.removed_files, 0);
        assert!(a.exists() && b.exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sweep_keeps_prefixed_files() {
        let dir = make_temp_dir("keep");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        let keeper_prefix = format!(
            "{:016x}-",
            crate::thumbnails::path_hash(Path::new("/fake/kept.jpg"))
        );
        let junk_prefix = format!(
            "{:016x}-",
            crate::thumbnails::path_hash(Path::new("/fake/other.jpg"))
        );
        let keeper = make_file(
            &thumbs,
            &format!("{keeper_prefix}0000001000.jpg"),
            100,
            30 * 24 * 3600,
        ); // very old…
        let junk = make_file(
            &thumbs,
            &format!("{junk_prefix}0000002000.jpg"),
            100,
            30 * 24 * 3600,
        ); // …same age

        let keep = vec![keeper_prefix]; // matches `keeper` only
        let policy = crate::settings::FolderCachePolicy {
            max_age_hours: Some(24),
            max_size_bytes: None,
        };
        let outcome = sweep_folder(&thumbs, &policy, &keep);

        assert!(keeper.exists(), "kept file must survive even when old");
        assert!(!junk.exists(), "non-kept old file must be evicted");
        assert_eq!(outcome.removed_files, 1);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn sweep_missing_dir_is_zero() {
        let policy = crate::settings::FolderCachePolicy {
            max_age_hours: Some(1),
            max_size_bytes: Some(10),
        };
        let outcome = sweep_folder(Path::new("/definitely/missing/dir"), &policy, &[]);
        assert_eq!(outcome.removed_files, 0);
        assert_eq!(outcome.removed_bytes, 0);
    }

    #[test]
    fn clear_folder_deletes_everything_but_keeps_the_dir() {
        let dir = make_temp_dir("clear");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        make_file(&thumbs, "a.jpg", 100, 0);
        make_file(&thumbs, "b.jpg", 250, 0);
        fs::create_dir_all(thumbs.join("nested"))
            .expect("mkdir nested — subfolders are left alone");

        let outcome = clear_folder(&thumbs, &[]);

        assert_eq!(outcome.removed_files, 2);
        assert_eq!(outcome.removed_bytes, 350);
        assert!(thumbs.is_dir(), "the folder itself must be kept");
        assert!(
            thumbs.join("nested").is_dir(),
            "subfolders must be left alone"
        );
        assert_eq!(folder_info(&thumbs).files, 0);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clear_folder_keeps_prefixed_files() {
        let dir = make_temp_dir("clear-keep");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir");
        let keeper_prefix = format!(
            "{:016x}-",
            crate::thumbnails::path_hash(Path::new("/fake/kept.jpg"))
        );
        let other_prefix = format!(
            "{:016x}-",
            crate::thumbnails::path_hash(Path::new("/fake/other.jpg"))
        );
        let keeper = make_file(&thumbs, &format!("{keeper_prefix}0000001000.jpg"), 100, 0);
        let other = make_file(&thumbs, &format!("{other_prefix}0000002000.jpg"), 100, 0);

        let keep = vec![keeper_prefix];
        let outcome = clear_folder(&thumbs, &keep);

        assert!(keeper.exists(), "kept file must survive the clear");
        assert!(!other.exists(), "non-kept file must be removed");
        assert_eq!(outcome.removed_files, 1);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn clear_folder_missing_dir_is_zero() {
        let outcome = clear_folder(Path::new("/definitely/missing/dir"), &[]);
        assert_eq!(outcome.removed_files, 0);
        assert_eq!(outcome.removed_bytes, 0);
    }

    #[test]
    fn apply_policy_sweeps_in_limited_mode() {
        let dir = make_temp_dir("apply-limited");
        let thumbs = dir.join("thumbnails");
        let previews = dir.join("previews");
        fs::create_dir_all(&thumbs).expect("mkdir thumbs");
        fs::create_dir_all(&previews).expect("mkdir previews");
        make_file(&thumbs, "stale.jpg", 10, 30 * 24 * 3600);
        make_file(&previews, "stale.jpg", 10, 30 * 24 * 3600);
        make_file(&thumbs, "fresh.jpg", 10, 0);
        make_file(&previews, "fresh.jpg", 10, 0);

        let policy = crate::settings::CachePolicy {
            mode: crate::settings::CachePolicyMode::Limited,
            thumbnails: crate::settings::FolderCachePolicy {
                max_age_hours: Some(24),
                max_size_bytes: None,
            },
            previews: crate::settings::FolderCachePolicy {
                max_age_hours: Some(24),
                max_size_bytes: None,
            },
        };
        let outcome = apply_policy(&thumbs, &previews, &policy, &[]);

        assert_eq!(outcome.removed_files, 2); // both stale files
        assert!(thumbs.join("fresh.jpg").exists() && previews.join("fresh.jpg").exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn apply_policy_clears_in_never_cache_mode() {
        let dir = make_temp_dir("apply-never");
        let thumbs = dir.join("thumbnails");
        fs::create_dir_all(&thumbs).expect("mkdir thumbs");
        make_file(&thumbs, "a.jpg", 10, 0); // fresh — would survive a sweep, must go in neverCache mode
        make_file(&thumbs, "b.jpg", 10, 0);

        let policy = crate::settings::CachePolicy {
            mode: crate::settings::CachePolicyMode::NeverCache,
            thumbnails: crate::settings::FolderCachePolicy {
                max_age_hours: Some(24),
                max_size_bytes: None,
            },
            previews: crate::settings::FolderCachePolicy {
                max_age_hours: Some(24),
                max_size_bytes: None,
            },
        };
        let outcome = apply_policy(&thumbs, &dir.join("previews"), &policy, &[]);

        assert_eq!(outcome.removed_files, 2); // everything gone — limits ignored
        assert_eq!(folder_info(&thumbs).files, 0);

        fs::remove_dir_all(&dir).ok();
    }
}
