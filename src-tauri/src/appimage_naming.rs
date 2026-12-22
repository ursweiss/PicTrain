//! Canonical AppImage filename (PT-55).
//!
//! The Tauri updater replaces an AppImage **in place** — it writes the new
//! bytes over the file the app is running from — so the filename from the
//! initial download (version included) survives every update forever.
//! Field-verified: an rc.4 → rc.5 in-app update left the file named
//! `PicTrain_1.0.0-rc.4_amd64.AppImage`.
//!
//! This module gives the running AppImage a canonical, version-free name —
//! `PicTrain-<arch>.AppImage` — so the name can never go stale again. The
//! rename happens at the very start of `run()`, before Tauri assembles
//! anything: the stale-named process renames its own file, relaunches from
//! the canonical path and exits — a disposable process. Why relaunch instead
//! of renaming in place and carrying on: tauri captures `APPIMAGE` once at
//! process start (its `Env` snapshot), and both the updater's install path
//! (`extract_path`) and its relaunch (`process::restart`) read that snapshot
//! — a process that renames itself mid-session would hand a vanished path to
//! the next update install and to relaunch. The relaunched process gets the
//! canonical path from the AppImage runtime, so everything downstream is
//! consistent from the start.
//!
//! The pure parts (canonical name, the rename decision) are unit-tested; the
//! IO wrapper (guards, rename, relaunch) stays thin, like
//! `desktop_integration`'s — every failure path logs and continues normal
//! startup. The relaunch is loop-safe by construction: it only ever happens
//! after a successful rename, and the relaunched process runs from the
//! canonical name, so it takes the `UpToDate` branch.

use std::path::{Path, PathBuf};

/// The product name in the canonical AppImage filename.
pub const PRODUCT_NAME: &str = "PicTrain";

/// The architecture token used in the canonical filename, mirroring
/// tauri-bundler's AppImage/deb artifact naming (`Arch::X86_64 => "amd64"`).
/// Other architectures pass through unchanged — `aarch64` is already the
/// conventional token (the macOS bundles use it too).
pub fn canonical_arch_token(arch: &str) -> &str {
    if arch == "x86_64" {
        "amd64"
    } else {
        arch
    }
}

/// The canonical AppImage filename for the given build architecture
/// (`std::env::consts::ARCH` at the call site): `PicTrain-amd64.AppImage` on
/// x86_64, `PicTrain-aarch64.AppImage` on ARM64, ...
pub fn canonical_file_name(arch: &str) -> String {
    format!("{PRODUCT_NAME}-{}.AppImage", canonical_arch_token(arch))
}

/// What the IO wrapper should do with the running AppImage.
#[derive(Debug)]
pub enum RenameDecision {
    /// The file already carries the canonical name.
    UpToDate,
    /// Rename to the canonical name in the same directory.
    Rename { target: PathBuf },
    /// The canonical name is taken by another entry — never replace it (it
    /// could be a different installation, possibly running).
    SkipExisting { target: PathBuf },
    /// The path has no file-name component — nothing sensible to rename.
    SkipNoFileName,
}

/// Pure decision. `target_taken` is computed by the IO wrapper with
/// `symlink_metadata` (catches dangling symlinks too). `UpToDate` is checked
/// first: when the file is already canonical the target *is* the file
/// itself, which must not count as "taken".
pub fn rename_decision(current: &Path, canonical_name: &str, target_taken: bool) -> RenameDecision {
    let Some(file_name) = current.file_name() else {
        return RenameDecision::SkipNoFileName;
    };
    if file_name == std::ffi::OsStr::new(canonical_name) {
        return RenameDecision::UpToDate;
    }
    let Some(target) = current.parent().map(|parent| parent.join(canonical_name)) else {
        return RenameDecision::SkipNoFileName;
    };
    if target_taken {
        return RenameDecision::SkipExisting { target };
    }
    RenameDecision::Rename { target }
}

/// Renames the running AppImage to the canonical name and relaunches from
/// it. Returns `true` when the caller must exit now (a new process was
/// spawned from the canonical path); `false` means "continue normal
/// startup" — for every no-op, skip and failure.
///
/// Best effort throughout (the `desktop_integration` pattern): a failure is
/// logged and never blocks startup. If the rename succeeds but the relaunch
/// spawn fails, the session continues — the file is already canonical for
/// the next launch, and this process keeps running from its own inode.
pub fn relaunch_under_canonical_name_if_needed() -> bool {
    // E2E test builds must never touch the real files.
    if std::env::var_os("TAURI_WEBDRIVER_PORT").is_some() {
        return false;
    }
    // Only the AppImage installation has a file to rename — the runtime
    // sets APPIMAGE; every other install method has no such file.
    let Some(appimage) = std::env::var_os("APPIMAGE").filter(|value| !value.is_empty()) else {
        return false;
    };
    let current = PathBuf::from(appimage);
    // A symlinked launch path is the user's own arrangement: renaming the
    // link would leave the payload under its old name and can dangle after
    // a later launch. Leave it alone (a deliberate no-op, like the guards
    // above — not a failure, so not logged).
    if std::fs::symlink_metadata(&current).is_ok_and(|meta| meta.file_type().is_symlink()) {
        return false;
    }
    let canonical = canonical_file_name(std::env::consts::ARCH);
    let target_taken = current
        .parent()
        .map(|parent| parent.join(&canonical))
        .is_some_and(|target| std::fs::symlink_metadata(&target).is_ok());
    match rename_decision(&current, &canonical, target_taken) {
        RenameDecision::UpToDate | RenameDecision::SkipNoFileName => false,
        RenameDecision::SkipExisting { target } => {
            eprintln!(
                "appimage naming: canonical name {} already exists — leaving {} as is",
                target.display(),
                current.display()
            );
            false
        }
        RenameDecision::Rename { target } => match std::fs::rename(&current, &target) {
            Err(err) => {
                eprintln!(
                    "appimage naming: cannot rename {} to {}: {err}",
                    current.display(),
                    target.display()
                );
                false
            }
            Ok(()) => {
                // Relaunch from the canonical path so the new session's
                // APPIMAGE — set by the AppImage runtime from the exec path,
                // and everything downstream of it (the updater's install
                // path, relaunch, the desktop entry) — is the canonical one.
                // The explicit env entry keeps the child from inheriting the
                // stale value under any runtime behaviour. The original
                // arguments carry over, so the new session opens what this
                // launch was going to open.
                let spawned = std::process::Command::new(&target)
                    .args(std::env::args_os().skip(1))
                    .env("APPIMAGE", &target)
                    .spawn();
                match spawned {
                    Ok(_) => true,
                    Err(err) => {
                        eprintln!(
                            "appimage naming: renamed to {} but relaunch failed: {err}",
                            target.display()
                        );
                        false
                    }
                }
            }
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arch_token_maps_x86_64_to_amd64_and_passes_the_rest_through() {
        assert_eq!(canonical_arch_token("x86_64"), "amd64");
        assert_eq!(canonical_arch_token("aarch64"), "aarch64");
        assert_eq!(canonical_arch_token("armv7l"), "armv7l");
    }

    #[test]
    fn canonical_names_for_the_shipped_architectures() {
        assert_eq!(canonical_file_name("x86_64"), "PicTrain-amd64.AppImage");
        assert_eq!(canonical_file_name("aarch64"), "PicTrain-aarch64.AppImage");
    }

    #[test]
    fn stale_names_rename_to_the_canonical_target_in_the_same_directory() {
        // The field-verified rc.4 name, and an arbitrary user-chosen name.
        for current in [
            "/home/u/Downloads/PicTrain_1.0.0-rc.4_amd64.AppImage",
            "/home/u/my-pictrain.AppImage",
        ] {
            match rename_decision(Path::new(current), "PicTrain-amd64.AppImage", false) {
                RenameDecision::Rename { target } => {
                    let expected = format!(
                        "{}/PicTrain-amd64.AppImage",
                        Path::new(current).parent().unwrap().display()
                    );
                    assert_eq!(target, PathBuf::from(expected), "{current}");
                }
                other => panic!("expected Rename for {current}, got {other:?}"),
            }
        }
    }

    #[test]
    fn an_already_canonical_file_is_up_to_date_even_when_the_target_is_taken() {
        // The target of an already-canonical file IS the file itself — it
        // must not count as "taken".
        let current = Path::new("/home/u/PicTrain-amd64.AppImage");
        assert!(matches!(
            rename_decision(current, "PicTrain-amd64.AppImage", true),
            RenameDecision::UpToDate
        ));
    }

    #[test]
    fn a_taken_canonical_name_is_never_replaced() {
        let current = Path::new("/home/u/PicTrain_1.0.0-rc.4_amd64.AppImage");
        match rename_decision(current, "PicTrain-amd64.AppImage", true) {
            RenameDecision::SkipExisting { target } => {
                assert_eq!(target, Path::new("/home/u/PicTrain-amd64.AppImage"));
            }
            other => panic!("expected SkipExisting, got {other:?}"),
        }
    }

    #[test]
    fn paths_without_a_file_name_are_skipped() {
        assert!(matches!(
            rename_decision(Path::new("/"), "PicTrain-amd64.AppImage", false),
            RenameDecision::SkipNoFileName
        ));
    }
}
