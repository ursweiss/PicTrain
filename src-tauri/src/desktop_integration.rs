//! Linux desktop integration for the AppImage artifact (PT-7).
//!
//! An AppImage registers nothing with the OS on its own: for PicTrain to
//! appear in the desktop menu and in "Open with" for image files, a
//! `.desktop` entry with a `MimeType=` list must exist in an XDG applications
//! directory. The packaged artifacts (deb/rpm/pacman) get this from the
//! package manager; the AppImage does it itself here — a *user-level* entry
//! under `~/.local/share/applications/`, refreshed on every launch so that
//! renaming or updating the AppImage file can never leave a stale `Exec=`
//! behind (the failure mode seen with other self-registering AppImages).
//!
//! Registration only makes PicTrain a *candidate* for image files: the module
//! never sets a default application (`xdg-mime default` is never called) —
//! choosing the default stays a deliberate user action.
//!
//! The pure logic (entry content, `Exec=` parsing, refresh/stale decisions)
//! is unit-tested; the IO wrapper stays thin, like the `commands/` layer.

use std::path::{Path, PathBuf};

/// Desktop-entry file name — identifier-based so it never collides with the
/// system `PicTrain.desktop` that a deb/rpm install provides.
pub const ENTRY_FILE_NAME: &str = "com.pictrain.viewer.desktop";

/// Icon file name installed under `icons/hicolor/512x512/apps/`.
pub const ICON_FILE_NAME: &str = "com.pictrain.viewer.png";

/// Pre-rename registration files (identifier was `com.pictrain.app`, PT-7).
/// Removed on launch so the rename cannot leave duplicate menu entries.
const LEGACY_ENTRY_FILE_NAME: &str = "com.pictrain.app.desktop";
const LEGACY_ICON_FILE_NAME: &str = "com.pictrain.app.png";

/// The image MIME types PicTrain opens — one per format in
/// `image_list::SUPPORTED_FORMATS` plus the HEIC family (PT-23: `image/heic`
/// and `image/heif` cover `.heic`/`.heif`/`.hif`; the tests below guard the
/// sync).
pub const MIME_TYPES: &str = "image/jpeg;image/png;image/tiff;image/gif;image/webp;image/bmp;image/vnd.microsoft.icon;image/heic;image/heif";

const APP_NAME: &str = "PicTrain";
const GENERIC_NAME: &str = "Image Viewer";
const COMMENT: &str = "Fast, keyboard-driven image viewer and slideshow";
const CATEGORIES: &str = "Graphics;2DGraphics;RasterGraphics;Viewer;Photography;";
const KEYWORDS: &str = "images;photos;viewer;slideshow";

/// The bundled application icon (512×512), installed as the entry's icon.
const ICON_BYTES: &[u8] = include_bytes!("../icons/icon.png");

/// Builds the desktop-entry content for the given AppImage and icon paths.
///
/// `Exec=` is quoted (paths may contain spaces) and carries the `%F` field
/// code, so the desktop environment passes file paths as arguments — one
/// process for multiple files.
pub fn desktop_entry(appimage_path: &str, icon_path: &str) -> String {
    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Version=1.0\n\
         Name={APP_NAME}\n\
         GenericName={GENERIC_NAME}\n\
         Comment={COMMENT}\n\
         Exec=\"{appimage_path}\" %F\n\
         Icon={icon_path}\n\
         Terminal=false\n\
         Categories={CATEGORIES}\n\
         StartupNotify=true\n\
         StartupWMClass=pictrain\n\
         Keywords={KEYWORDS}\n\
         MimeType={MIME_TYPES}\n"
    )
}

/// Extracts the executable path from an entry's `Exec=` line.
///
/// Handles the quoted form (`Exec="/path with space/App" %F`) and the
/// unquoted form (`Exec=/usr/bin/pictrain %F`). Returns `None` when there is
/// no `Exec=` line, it is unparseable, or the target is empty.
pub fn exec_target(entry: &str) -> Option<String> {
    let line = entry.lines().find(|l| l.starts_with("Exec="))?;
    let rest = line["Exec=".len()..].trim();
    let target = if let Some(after_quote) = rest.strip_prefix('"') {
        let end = after_quote.find('"')?;
        &after_quote[..end]
    } else {
        let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
        &rest[..end]
    };
    if target.is_empty() {
        None
    } else {
        Some(target.to_string())
    }
}

/// True when the entry must be rewritten: missing, or its content differs
/// from the freshly generated one (a renamed/updated AppImage changes the
/// `Exec=` line).
pub fn refresh_needed(existing: Option<&str>, expected: &str) -> bool {
    existing != Some(expected)
}

/// What to do with an existing entry when PicTrain is *not* running as an
/// AppImage (deb/rpm/pacman install or a plain binary).
#[derive(Debug, PartialEq, Eq)]
pub enum StaleAction {
    /// Leave the entry untouched.
    Keep,
    /// Remove the entry — its AppImage no longer exists.
    Remove,
}

/// Self-heal decision for the non-AppImage case: remove the user-level entry
/// only when its `Exec=` target is gone. An unparseable entry is kept (never
/// touch what cannot be understood); a missing entry is a no-op.
pub fn non_appimage_action(existing: Option<&str>, target_exists: bool) -> StaleAction {
    match existing.and_then(exec_target) {
        None => StaleAction::Keep,
        Some(_) if target_exists => StaleAction::Keep,
        Some(_) => StaleAction::Remove,
    }
}

/// Paths of the desktop entry and the icon under an XDG data directory
/// (`~/.local/share` or `$XDG_DATA_HOME`).
pub fn entry_paths(data_dir: &Path) -> (PathBuf, PathBuf) {
    (
        entry_path_for(data_dir, ENTRY_FILE_NAME),
        icon_path_for(data_dir, ICON_FILE_NAME),
    )
}

fn entry_path_for(data_dir: &Path, file_name: &str) -> PathBuf {
    data_dir.join("applications").join(file_name)
}

fn icon_path_for(data_dir: &Path, file_name: &str) -> PathBuf {
    data_dir
        .join("icons")
        .join("hicolor")
        .join("512x512")
        .join("apps")
        .join(file_name)
}

/// Removes the pre-rename registration files (identifier `com.pictrain.app`).
/// Returns `true` when the legacy entry was removed — the desktop database
/// then needs a refresh.
fn remove_legacy_registration(data_dir: &Path) -> bool {
    let legacy_entry = entry_path_for(data_dir, LEGACY_ENTRY_FILE_NAME);
    let mut removed_entry = false;
    if legacy_entry.exists() {
        match std::fs::remove_file(&legacy_entry) {
            Ok(()) => removed_entry = true,
            Err(e) => eprintln!(
                "desktop integration: cannot remove legacy {}: {e}",
                legacy_entry.display()
            ),
        }
    }
    let legacy_icon = icon_path_for(data_dir, LEGACY_ICON_FILE_NAME);
    if legacy_icon.exists() {
        if let Err(e) = std::fs::remove_file(&legacy_icon) {
            eprintln!(
                "desktop integration: cannot remove legacy icon {}: {e}",
                legacy_icon.display()
            );
        }
    }
    removed_entry
}

/// Registration entry point — called from `run()` setup on Linux.
///
/// Best effort throughout: a failure is logged and never blocks startup.
pub fn register_if_appimage() {
    // E2E test builds must never touch the real user registration.
    if std::env::var_os("TAURI_WEBDRIVER_PORT").is_some() {
        return;
    }
    let Some(data_dir) = dirs::data_dir() else {
        eprintln!("desktop integration: no data dir found — skipping");
        return;
    };
    let (entry_path, icon_path) = entry_paths(&data_dir);
    // Migration: drop the pre-rename (com.pictrain.app) entry so the rename
    // cannot leave a duplicate menu entry behind.
    let mut changed = remove_legacy_registration(&data_dir);

    match std::env::var_os("APPIMAGE") {
        // Running as an AppImage: keep the user-level entry in sync.
        Some(appimage) => {
            let existing = read_entry(&entry_path);
            let expected = desktop_entry(&appimage.to_string_lossy(), &icon_path.to_string_lossy());
            if refresh_needed(existing.as_deref(), &expected) {
                if let Err(e) = write_file(&entry_path, expected.as_bytes()) {
                    eprintln!(
                        "desktop integration: cannot write {}: {e}",
                        entry_path.display()
                    );
                    return;
                }
                changed = true;
            }
            if !icon_path.exists() {
                if let Err(e) = write_file(&icon_path, ICON_BYTES) {
                    eprintln!(
                        "desktop integration: cannot write icon {}: {e}",
                        icon_path.display()
                    );
                } else {
                    changed = true;
                }
            }
            if changed {
                refresh_desktop_database(&data_dir);
            }
        }
        // Not an AppImage: remove the entry if its AppImage is gone.
        None => {
            let existing = read_entry(&entry_path);
            let target_exists = existing
                .as_deref()
                .and_then(exec_target)
                .map(|t| Path::new(&t).exists())
                .unwrap_or(true);
            let stale_removed =
                if non_appimage_action(existing.as_deref(), target_exists) == StaleAction::Remove {
                    match std::fs::remove_file(&entry_path) {
                        Ok(()) => true,
                        Err(e) => {
                            eprintln!(
                                "desktop integration: cannot remove stale {}: {e}",
                                entry_path.display()
                            );
                            false
                        }
                    }
                } else {
                    false
                };
            if changed || stale_removed {
                refresh_desktop_database(&data_dir);
            }
        }
    }
}

/// Reads the entry file; `None` when it does not exist (read errors are
/// logged and treated as "no entry" — the file is then rewritten).
fn read_entry(path: &Path) -> Option<String> {
    match std::fs::read_to_string(path) {
        Ok(content) => Some(content),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => {
            eprintln!("desktop integration: cannot read {}: {e}", path.display());
            None
        }
    }
}

/// Writes a file, creating parent directories as needed.
fn write_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(path, bytes)
}

/// Best-effort MIME/database refresh so desktop environments pick the entry
/// up without waiting for their next sweep.
fn refresh_desktop_database(data_dir: &Path) {
    let applications = data_dir.join("applications");
    match std::process::Command::new("update-desktop-database")
        .arg(&applications)
        .status()
    {
        Ok(status) if !status.success() => {
            eprintln!("desktop integration: update-desktop-database exited with {status}");
        }
        Err(e) => {
            eprintln!("desktop integration: update-desktop-database unavailable: {e}");
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ICON: &str = "/home/u/.local/share/icons/hicolor/512x512/apps/com.pictrain.viewer.png";

    #[test]
    fn desktop_entry_declares_all_image_mime_types() {
        let entry = desktop_entry("/home/u/Apps/PicTrain.AppImage", ICON);
        assert!(
            entry.contains(
                "MimeType=image/jpeg;image/png;image/tiff;image/gif;image/webp;image/bmp;image/vnd.microsoft.icon;image/heic;image/heif\n"
            ),
            "MimeType line missing or wrong"
        );
    }

    #[test]
    fn desktop_entry_quotes_the_appimage_path_and_passes_files() {
        let entry = desktop_entry("/home/u/My Apps/PicTrain.AppImage", ICON);
        assert!(entry.contains("Exec=\"/home/u/My Apps/PicTrain.AppImage\" %F\n"));
    }

    #[test]
    fn desktop_entry_has_the_required_basic_fields() {
        let entry = desktop_entry("/app.AppImage", ICON);
        for expected in [
            "[Desktop Entry]\n",
            "Type=Application\n",
            "Name=PicTrain\n",
            "GenericName=Image Viewer\n",
            &format!("Icon={ICON}\n"),
            "Terminal=false\n",
            "Categories=Graphics;2DGraphics;RasterGraphics;Viewer;Photography;\n",
            "StartupNotify=true\n",
            "StartupWMClass=pictrain\n",
        ] {
            assert!(entry.contains(expected), "missing {expected:?}");
        }
    }

    #[test]
    fn mime_types_cover_the_supported_formats_and_the_heic_family() {
        // Sync guard with image_list::SUPPORTED_FORMATS (Jpeg, Png, Tiff,
        // Gif, WebP, Bmp, Ico) + the HEIC family (PT-23: image/heic and
        // image/heif).
        assert_eq!(MIME_TYPES.split(';').count(), 9);
    }

    #[test]
    fn exec_target_parses_the_quoted_form() {
        let entry = "Exec=\"/home/u/My Apps/PicTrain.AppImage\" %F\n";
        assert_eq!(
            exec_target(entry).as_deref(),
            Some("/home/u/My Apps/PicTrain.AppImage")
        );
    }

    #[test]
    fn exec_target_parses_the_unquoted_form() {
        let entry = "Exec=/usr/bin/pictrain %F\n";
        assert_eq!(exec_target(entry).as_deref(), Some("/usr/bin/pictrain"));
    }

    #[test]
    fn exec_target_returns_none_without_a_usable_exec_line() {
        assert_eq!(exec_target("Name=PicTrain\n"), None);
        assert_eq!(exec_target("Exec=\n"), None);
        assert_eq!(exec_target("Exec=\"\" %F\n"), None);
    }

    #[test]
    fn refresh_needed_detects_missing_or_changed_entries() {
        let expected = desktop_entry("/app.AppImage", ICON);
        assert!(refresh_needed(None, &expected));
        assert!(refresh_needed(Some("stale content"), &expected));
        assert!(!refresh_needed(Some(&expected), &expected));
        // A renamed AppImage changes the Exec= line → refresh.
        let renamed = desktop_entry("/app-v2.AppImage", ICON);
        assert!(refresh_needed(Some(&expected), &renamed));
    }

    #[test]
    fn non_appimage_action_keeps_when_entry_or_target_is_usable() {
        assert_eq!(non_appimage_action(None, true), StaleAction::Keep);
        let entry = "Exec=\"/apps/PicTrain.AppImage\" %F\n";
        assert_eq!(non_appimage_action(Some(entry), true), StaleAction::Keep);
        // Unparseable entries are never touched.
        assert_eq!(
            non_appimage_action(Some("Name=PicTrain\n"), false),
            StaleAction::Keep
        );
    }

    #[test]
    fn non_appimage_action_removes_only_when_the_target_is_gone() {
        let entry = "Exec=\"/apps/PicTrain.AppImage\" %F\n";
        assert_eq!(non_appimage_action(Some(entry), false), StaleAction::Remove);
    }

    #[test]
    fn entry_paths_live_under_the_xdg_data_dir() {
        let (entry, icon) = entry_paths(Path::new("/home/u/.local/share"));
        assert_eq!(
            entry,
            PathBuf::from("/home/u/.local/share/applications/com.pictrain.viewer.desktop")
        );
        assert_eq!(
            icon,
            PathBuf::from(
                "/home/u/.local/share/icons/hicolor/512x512/apps/com.pictrain.viewer.png"
            )
        );
    }
}
