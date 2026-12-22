//! Thin wrappers for the update surface (PT-5 + PT-54). The installation
//! classification lives in `crate::update_support`; this file gathers the
//! facts (env vars, executable path, os-release, target OS), owns the Tauri
//! surface, and — since PT-54 — runs update checks for the selected release
//! channel (the channel logic is the pure, unit-tested part below).

use serde::Serialize;
use tauri::{Manager, Runtime, Webview};
use tauri_plugin_updater::UpdaterExt;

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

// --- Release channels (PT-54) -------------------------------------------------
//
// The plugin's JS `check()` cannot override the manifest endpoint (it is
// build-time config; multiple endpoints are a fallback list, not channels),
// so the channel selection lives here: `UpdaterBuilder::endpoints()` sets the
// feed per check, and everything after that — manifest fetch, version
// comparison, minisign verification config (pubkey + requireSignedVersion),
// the resource-table `Update` the installer consumes — is the plugin's own
// untouched machinery. The frontend wraps the returned metadata in the
// plugin's exported `Update` class, so download + install stay on the plugin
// path (no re-implementation, no new trust surface).

/// The stable channel's manifest endpoint — identical to the
/// `plugins.updater.endpoints` value in tauri.conf.json: GitHub resolves
/// "latest" to the newest non-pre-release, so RC builds never appear here.
const STABLE_FEED_URL: &str =
    "https://github.com/ursweiss/PicTrain/releases/latest/download/latest.json";

/// Base for the pre-release channel's per-release manifests. Every published
/// release carries its own self-contained `latest.json` (tauri-action's
/// `uploadUpdaterJson`: platform entries with asset-ID URLs + signatures);
/// the pre-release channel checks the newest one. The frontend discovers the
/// tag via the GitHub releases API and passes it in — validated below.
const RELEASE_FEED_BASE: &str = "https://github.com/ursweiss/PicTrain/releases/download";

/// The settings value of the pre-release channel (src/settings.js
/// `UPDATE_CHANNELS`). Unknown channel values fall back to stable, mirroring
/// the settings merge for invalid persisted values.
pub const CHANNEL_PRE_RELEASE: &str = "preRelease";

/// Validates a release tag for URL construction — a strict allow-list of the
/// two release forms the project ships (docs/release.md): `vX.Y.Z` and
/// `vX.Y.Z-rc.N`. Fail-closed: anything else (paths, query characters, empty
/// or non-numeric segments) is an error, never part of a URL. The repo is
/// hardcoded, so a validated tag is the only input the webview can influence;
/// numeric magnitude is not checked (the tag is machine-generated — the
/// plugin's semver comparator operates on the manifest's version, not this).
fn validate_release_tag(tag: &str) -> Result<(), String> {
    let invalid = || format!("invalid release tag: {tag:?}");
    let rest = tag
        .strip_prefix('v')
        .filter(|rest| !rest.is_empty() && rest.len() <= 63)
        .ok_or_else(invalid)?;
    // Optional `-rc.N` suffix — the project's only pre-release form.
    let version = if let Some((version, rc)) = rest.split_once("-rc.") {
        if rc.is_empty() || !rc.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid());
        }
        version
    } else {
        rest
    };
    let parts: Vec<&str> = version.split('.').collect();
    if parts.len() != 3 {
        return Err(invalid());
    }
    for part in parts {
        if part.is_empty() || !part.bytes().all(|b| b.is_ascii_digit()) {
            return Err(invalid());
        }
    }
    Ok(())
}

/// The manifest URL for a channel. The pre-release channel requires a
/// validated tag; every other value (including unknown channels) gets the
/// stable endpoint — the safe default.
fn feed_url(channel: &str, tag: Option<&str>) -> Result<String, String> {
    if channel == CHANNEL_PRE_RELEASE {
        let tag =
            tag.ok_or_else(|| "the pre-release channel requires a release tag".to_string())?;
        validate_release_tag(tag)?;
        Ok(format!("{RELEASE_FEED_BASE}/{tag}/latest.json"))
    } else {
        Ok(STABLE_FEED_URL.to_string())
    }
}

/// Update metadata in the exact shape the plugin's `check` command returns
/// (tauri-plugin-updater 2.14.1, `commands.rs` `Metadata` — camelCase serde).
/// The frontend's `Update` class reads exactly these fields; a plugin upgrade
/// must re-verify the shape (plan PT-54, coupling note).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateMetadata {
    rid: tauri::ResourceId,
    current_version: String,
    version: String,
    date: Option<String>,
    body: Option<String>,
    raw_json: serde_json::Value,
}

/// Checks the selected release channel (PT-54) and returns the update in the
/// plugin's own metadata shape — `null` when the channel has nothing newer.
/// The install path is unchanged: the frontend hands the `rid` to the
/// plugin's `download_and_install`, which downloads through the manifest URL
/// and verifies the minisign signature before installing.
#[tauri::command]
pub async fn update_check_channel<R: Runtime>(
    webview: Webview<R>,
    channel: String,
    tag: Option<String>,
) -> Result<Option<UpdateMetadata>, String> {
    let url = feed_url(&channel, tag.as_deref())?;
    let endpoint = url
        .parse::<tauri::Url>()
        .map_err(|e| format!("feed URL {url} is not a valid URL: {e}"))?;

    // The builder clones the plugin config (pubkey, requireSignedVersion,
    // version comparator); only the endpoint list is overridden.
    let updater = webview
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;

    let Some(update) = update else {
        return Ok(None);
    };
    // Same construction as the plugin's own check command: the fields are
    // read before the update moves into the resource table, whose id the
    // frontend passes back to `download_and_install`.
    let metadata = UpdateMetadata {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date: update.date.map(|date| date.to_string()),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    };
    Ok(Some(metadata))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_the_two_released_tag_forms() {
        for tag in [
            "v1.0.0",
            "v0.2.0",
            "v10.20.30",
            "v1.0.0-rc.1",
            "v1.0.0-rc.12",
            "v123.456.789-rc.4",
        ] {
            assert!(validate_release_tag(tag).is_ok(), "{tag}");
        }
    }

    #[test]
    fn rejects_everything_else() {
        for tag in [
            "",
            "1.0.0",  // no `v` prefix
            "V1.0.0", // case-sensitive
            "v",
            "v1",
            "v1.0",
            "v1.0.0.0",         // one segment too many
            "v1.0.0-",          // empty rc
            "v1.0.0-rc",        // rc without the dot+number
            "v1.0.0-rc.",       // empty rc number
            "v1.0.0-rc.x",      // non-numeric rc
            "v1.0.0-rc.1-2",    // trailing junk after the rc
            "v1.0.0-rcx.1",     // near-miss suffix
            "v1.0.0/../../etc", // path traversal
            "v1.0.0?x=1",       // query
            "v1.0.0#frag",      // fragment
            "v1.0.0 ",          // trailing space
            " v1.0.0",          // leading space
            "vv1.0.0",          // double prefix
        ] {
            assert!(validate_release_tag(tag).is_err(), "{tag:?}");
        }
        // The length cap: more than 63 characters after the `v` — all-numeric
        // otherwise, so only the cap can reject it.
        let long = format!("v1.0.0-rc.{}", "9".repeat(55));
        assert!(long.len() > 64);
        assert!(validate_release_tag(&long).is_err());
    }

    #[test]
    fn stable_channel_ignores_the_tag() {
        assert_eq!(feed_url("stable", None).unwrap(), STABLE_FEED_URL);
        assert_eq!(
            feed_url("stable", Some("v1.0.0-rc.1")).unwrap(),
            STABLE_FEED_URL
        );
        // Unknown channels fall back to stable (the settings merge does the
        // same for invalid persisted values).
        assert_eq!(feed_url("", None).unwrap(), STABLE_FEED_URL);
        assert_eq!(
            feed_url("banana", Some("whatever")).unwrap(),
            STABLE_FEED_URL
        );
    }

    #[test]
    fn pre_release_channel_builds_the_tag_url() {
        assert_eq!(
            feed_url(CHANNEL_PRE_RELEASE, Some("v1.0.0-rc.4")).unwrap(),
            "https://github.com/ursweiss/PicTrain/releases/download/v1.0.0-rc.4/latest.json"
        );
        // A tag is required, and it must validate — an invalid or missing tag
        // is an error, never a URL fragment.
        assert!(feed_url(CHANNEL_PRE_RELEASE, None).is_err());
        assert!(feed_url(CHANNEL_PRE_RELEASE, Some("v1.0.0/../../etc")).is_err());
    }
}
