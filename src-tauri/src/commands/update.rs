//! Thin wrapper for the update-support detection (PT-5). The classification
//! lives in `crate::update_support`; this file only gathers the facts (env
//! vars, executable path, os-release, target OS) and owns the Tauri surface.

use serde::Serialize;

/// What the frontend needs to know before it offers an update.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSupportInfo {
    /// The classified installation kind (see `crate::update_support`).
    pub kind: crate::update_support::InstallationKind,
    /// Whether in-place updates are offered for this installation.
    pub supports_in_place_update: bool,
    /// Whether the install step needs an admin prompt (deb/rpm only).
    pub requires_admin_prompt: bool,
}

/// Reports how the running PicTrain is installed, so the frontend can gate
/// the update UI — and skip update checks entirely for dev/E2E/build-tree
/// binaries. Best effort: unreadable inputs degrade to `PackageManaged`,
/// never to an error the frontend has to special-case.
#[tauri::command]
pub fn update_installation_info() -> Result<UpdateSupportInfo, String> {
    use crate::update_support::{detect, InstallFacts, TargetOs};

    let target_os = if cfg!(target_os = "linux") {
        TargetOs::Linux
    } else if cfg!(target_os = "windows") {
        TargetOs::Windows
    } else if cfg!(target_os = "macos") {
        TargetOs::MacOS
    } else {
        TargetOs::Other
    };

    let appimage = std::env::var("APPIMAGE").ok();
    let exe = std::env::current_exe().ok();
    let exe_path = exe.as_deref().and_then(std::path::Path::to_str);
    // /etc/os-release only matters on Linux and is best effort.
    let os_release = if target_os == TargetOs::Linux {
        std::fs::read_to_string("/etc/os-release").ok()
    } else {
        None
    };

    let facts = InstallFacts {
        debug_build: cfg!(debug_assertions),
        target_os,
        appimage: appimage.as_deref(),
        exe_path,
        os_release: os_release.as_deref(),
    };
    let kind = detect(&facts);
    Ok(UpdateSupportInfo {
        kind,
        supports_in_place_update: kind.supports_in_place_update(),
        requires_admin_prompt: kind.requires_admin_prompt(),
    })
}
