//! Installation-type detection for in-app updates (PT-5).
//!
//! Before offering an update the frontend needs to know what the running
//! PicTrain actually is: an AppImage replaces itself silently, a deb/rpm
//! needs an admin prompt (`dpkg -i` / `rpm -U` behind pkexec/sudo), a
//! pacman/AUR install is managed by the system package manager, and dev
//! builds must never check at all. The updater plugin picks its install
//! handler from the same facts at install time — this module mirrors that
//! classification so the UI can gate on it (and so dev/E2E/build-tree
//! binaries never fire a network check).
//!
//! Pure logic: the command layer gathers the inputs (env vars, executable
//! path, os-release, target OS) and passes them in as plain data; every
//! classification rule lives here, unit-tested without I/O.

use serde::Serialize;

/// The kind of installation the running PicTrain is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum InstallationKind {
    /// Linux AppImage — replaced in place, no admin rights needed.
    Appimage,
    /// Debian package — updated via `dpkg -i` behind an admin prompt.
    Deb,
    /// RPM package — updated via `rpm -U` behind an admin prompt.
    Rpm,
    /// Windows NSIS/MSI install — the installer performs the update and
    /// restarts the app itself.
    Windows,
    /// macOS app bundle. The swap itself is signature-verified and
    /// failure-safe, but the builds are unsigned (PT-16): after an update
    /// macOS may require a one-time manual approval in System Settings →
    /// Privacy & Security before the app starts again.
    MacosUnsigned,
    /// Package-manager-managed install (pacman/AUR) or an unrecognized
    /// system location — no in-place update; the UI shows a note instead.
    PackageManaged,
    /// Development build (`tauri dev` / debug profile) — updater disabled.
    Dev,
}

impl InstallationKind {
    /// Whether in-place updates are offered for this kind at all.
    pub fn supports_in_place_update(&self) -> bool {
        !matches!(self, Self::PackageManaged | Self::Dev)
    }

    /// Whether the install step needs an admin prompt (pkexec/sudo) —
    /// deb/rpm only; the UI says so before the user clicks Update.
    pub fn requires_admin_prompt(&self) -> bool {
        matches!(self, Self::Deb | Self::Rpm)
    }
}

/// Compile-time target OS, mapped from `cfg!` by the command layer so the
/// classification stays testable for every platform.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum TargetOs {
    /// Fallback for `InstallFacts::default()` — tests always set it explicitly.
    #[default]
    Linux,
    Windows,
    MacOS,
    Other,
}

/// Everything the classification needs, gathered by the command layer.
#[derive(Debug, Clone, Default)]
pub struct InstallFacts<'a> {
    /// `cfg!(debug_assertions)` — debug builds are never real installs.
    pub debug_build: bool,
    /// The compile-time target OS.
    pub target_os: TargetOs,
    /// The `APPIMAGE` env var — set by the AppImage runtime, `None` when unset.
    pub appimage: Option<&'a str>,
    /// Path of the running executable (best effort; `None` when unreadable).
    pub exe_path: Option<&'a str>,
    /// Contents of `/etc/os-release` (Linux, best effort).
    pub os_release: Option<&'a str>,
}

/// Classifies the installation from the gathered facts.
pub fn detect(facts: &InstallFacts<'_>) -> InstallationKind {
    if facts.debug_build {
        return InstallationKind::Dev;
    }
    match facts.target_os {
        TargetOs::MacOS => InstallationKind::MacosUnsigned,
        TargetOs::Windows => InstallationKind::Windows,
        TargetOs::Linux => detect_linux(facts),
        TargetOs::Other => InstallationKind::PackageManaged,
    }
}

fn detect_linux(facts: &InstallFacts<'_>) -> InstallationKind {
    // The AppImage runtime always sets APPIMAGE — the most reliable signal.
    if facts.appimage.is_some_and(|value| !value.is_empty()) {
        return InstallationKind::Appimage;
    }
    // deb/rpm install into /usr; anything else (a hand-placed binary, a
    // target/ build, ~/bin, /opt) is not an installation we can update.
    let in_system_prefix = facts.exe_path.is_some_and(|path| path.starts_with("/usr/"));
    if !in_system_prefix {
        return InstallationKind::PackageManaged;
    }
    // Distro family from os-release — it determines the package format the
    // system uses. Unknown/missing → managed externally (the safe fallback:
    // never offer an update path we cannot verify).
    match os_release_family(facts.os_release) {
        Some(DistroFamily::Deb) => InstallationKind::Deb,
        Some(DistroFamily::Rpm) => InstallationKind::Rpm,
        None => InstallationKind::PackageManaged,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DistroFamily {
    Deb,
    Rpm,
}

/// Parses the `ID=` / `ID_LIKE=` fields of os-release (line-anchored, quotes
/// stripped, lowercased). Best effort by design: an unparseable file means
/// "managed externally", never a wrong update path.
fn os_release_family(os_release: Option<&str>) -> Option<DistroFamily> {
    let text = os_release?;
    let mut id = String::new();
    let mut id_like = String::new();
    for line in text.lines() {
        let (slot, value) = if let Some(rest) = line.strip_prefix("ID=") {
            (&mut id, rest)
        } else if let Some(rest) = line.strip_prefix("ID_LIKE=") {
            (&mut id_like, rest)
        } else {
            continue;
        };
        *slot = value.trim().trim_matches('"').to_lowercase();
    }
    let families = id
        .split_whitespace()
        .chain(id_like.split_whitespace())
        .collect::<Vec<_>>();
    if families.iter().any(|f| matches!(*f, "debian" | "ubuntu")) {
        Some(DistroFamily::Deb)
    } else if families.iter().any(|f| {
        matches!(
            *f,
            "fedora" | "rhel" | "centos" | "suse" | "opensuse" | "mageia"
        )
    }) {
        Some(DistroFamily::Rpm)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn linux_facts() -> InstallFacts<'static> {
        InstallFacts {
            debug_build: false,
            target_os: TargetOs::Linux,
            appimage: None,
            exe_path: None,
            os_release: None,
        }
    }

    #[test]
    fn debug_build_is_dev_on_every_platform() {
        for target_os in [
            TargetOs::Linux,
            TargetOs::Windows,
            TargetOs::MacOS,
            TargetOs::Other,
        ] {
            let facts = InstallFacts {
                debug_build: true,
                target_os,
                ..InstallFacts::default()
            };
            assert_eq!(detect(&facts), InstallationKind::Dev, "{target_os:?}");
        }
    }

    #[test]
    fn macos_target_is_macos_unsigned() {
        let facts = InstallFacts {
            target_os: TargetOs::MacOS,
            ..InstallFacts::default()
        };
        assert_eq!(detect(&facts), InstallationKind::MacosUnsigned);
    }

    #[test]
    fn windows_target_is_windows() {
        let facts = InstallFacts {
            target_os: TargetOs::Windows,
            ..InstallFacts::default()
        };
        assert_eq!(detect(&facts), InstallationKind::Windows);
    }

    #[test]
    fn other_os_is_package_managed() {
        let facts = InstallFacts {
            target_os: TargetOs::Other,
            ..InstallFacts::default()
        };
        assert_eq!(detect(&facts), InstallationKind::PackageManaged);
    }

    #[test]
    fn appimage_env_wins_over_everything() {
        let mut facts = linux_facts();
        facts.appimage = Some("/home/user/PicTrain.AppImage");
        // Even a /usr path with a deb os-release stays AppImage — the runtime
        // signal is authoritative.
        facts.exe_path = Some("/usr/bin/pictrain");
        facts.os_release = Some("ID=debian\n");
        assert_eq!(detect(&facts), InstallationKind::Appimage);
    }

    #[test]
    fn empty_appimage_env_is_ignored() {
        let mut facts = linux_facts();
        facts.appimage = Some("");
        facts.exe_path = Some("/usr/bin/pictrain");
        facts.os_release = Some("ID=debian\n");
        assert_eq!(detect(&facts), InstallationKind::Deb);
    }

    #[test]
    fn debian_family_is_deb() {
        for os_release in [
            "ID=debian\nVERSION_ID=\"13\"\n",
            "ID=ubuntu\n",
            "ID=linuxmint\nID_LIKE=\"ubuntu debian\"\n",
        ] {
            let mut facts = linux_facts();
            facts.exe_path = Some("/usr/bin/pictrain");
            facts.os_release = Some(os_release);
            assert_eq!(detect(&facts), InstallationKind::Deb, "{os_release}");
        }
    }

    #[test]
    fn rpm_family_is_rpm() {
        for os_release in [
            "ID=fedora\n",
            "ID=opensuse-tumbleweed\nID_LIKE=suse\n",
            "ID=rocky\nID_LIKE=\"rhel centos fedora\"\n",
            "NAME=\"Fedora Linux\"\nID=fedora\nID_LIKE=\n",
        ] {
            let mut facts = linux_facts();
            facts.exe_path = Some("/usr/bin/pictrain");
            facts.os_release = Some(os_release);
            assert_eq!(detect(&facts), InstallationKind::Rpm, "{os_release}");
        }
    }

    #[test]
    fn arch_family_is_package_managed() {
        let mut facts = linux_facts();
        facts.exe_path = Some("/usr/bin/pictrain");
        facts.os_release = Some("ID=cachyos\nID_LIKE=arch\n");
        assert_eq!(detect(&facts), InstallationKind::PackageManaged);
    }

    #[test]
    fn unknown_or_missing_os_release_is_package_managed() {
        for os_release in [None, Some(""), Some("NAME=random\n"), Some("ID=plan9\n")] {
            let mut facts = linux_facts();
            facts.exe_path = Some("/usr/bin/pictrain");
            facts.os_release = os_release;
            assert_eq!(detect(&facts), InstallationKind::PackageManaged);
        }
    }

    #[test]
    fn non_usr_exe_paths_are_package_managed() {
        for exe_path in [
            Some("/home/user/bin/pictrain"),
            Some("/home/user/Git/PicTrain/src-tauri/target/release/pictrain"),
            Some("/opt/pictrain/pictrain"),
            None,
        ] {
            let mut facts = linux_facts();
            facts.exe_path = exe_path;
            facts.os_release = Some("ID=debian\n");
            assert_eq!(detect(&facts), InstallationKind::PackageManaged);
        }
    }

    #[test]
    fn predicates_cover_every_kind() {
        let kinds = [
            InstallationKind::Appimage,
            InstallationKind::Deb,
            InstallationKind::Rpm,
            InstallationKind::Windows,
            InstallationKind::MacosUnsigned,
            InstallationKind::PackageManaged,
            InstallationKind::Dev,
        ];
        for kind in kinds {
            let supported = kind.supports_in_place_update();
            let admin = kind.requires_admin_prompt();
            match kind {
                InstallationKind::Deb | InstallationKind::Rpm => {
                    assert!(supported && admin, "{kind:?}");
                }
                InstallationKind::PackageManaged | InstallationKind::Dev => {
                    assert!(!supported && !admin, "{kind:?}");
                }
                _ => {
                    assert!(supported && !admin, "{kind:?}");
                }
            }
        }
    }

    #[test]
    fn kind_serializes_camel_case() {
        let json = serde_json::to_value(InstallationKind::MacosUnsigned).expect("serializes");
        assert_eq!(json, serde_json::json!("macosUnsigned"));
        let json = serde_json::to_value(InstallationKind::PackageManaged).expect("serializes");
        assert_eq!(json, serde_json::json!("packageManaged"));
        let json = serde_json::to_value(InstallationKind::Appimage).expect("serializes");
        assert_eq!(json, serde_json::json!("appimage"));
    }
}
