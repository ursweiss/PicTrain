//! PicTrain application library.
//!
//! Contains the app entry point and the Tauri command surface. The frontend
//! talks to this through the image/settings commands below; all of the
//! logic lives in pure, unit-tested modules (`image_list`, `settings`).

mod commands;
pub(crate) mod image_list;
pub(crate) mod settings;
// The backend slideshow module is the pure-logic reference for the interval /
// order / repeat rules (it is pinned by Rust unit tests). The frontend
// (src/slideshow.js) owns the timer, the DOM and the actual playback, so the
// module is intentionally not wired into any Tauri command yet — suppress
// the dead-code warnings only for non-test builds where it is unused.
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod slideshow;
pub(crate) mod thumbnails;
pub(crate) mod window_state;

#[cfg(test)]
use image_list::ImageItem;
use tauri::Manager;

/// Extracts file-or-folder paths from CLI arguments.
///
/// Arguments that look like flags (start with `-`) are ignored; everything
/// else is treated as a path passed to the app. The executable path itself
/// is already skipped by the caller.
pub fn parse_startup_paths(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with('-')).collect()
}

/// Wires the main window's native GTK enter/leave-notify-event signals
/// (Linux only).
///
/// The signals fire when the pointer enters or leaves the window entirely —
/// the one moment the DOM cannot reliably detect. The backend emits
/// `pointer-left-window` / `pointer-entered-window` events so the frontend can
/// hide (and later re-show) the chrome instantly and without flicker.
///
/// Note: this is intentionally best-effort. If the window is not found or the
/// GTK signals cannot be connected, the frontend simply falls back to its
/// DOM-level leave/blur handling.
#[cfg(target_os = "linux")]
fn wire_pointer_leave(app: &tauri::App) {
    use gtk::prelude::*;
    use tauri::Emitter;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let Ok(gtk_window) = window.gtk_window() else {
        return;
    };

    let app_handle = app.handle().clone();
    gtk_window.connect_leave_notify_event(move |_, _| {
        let _ = app_handle.emit("pointer-left-window", ());
        gtk::glib::Propagation::Proceed
    });

    let app_handle = app.handle().clone();
    gtk_window.connect_enter_notify_event(move |_, _| {
        let _ = app_handle.emit("pointer-entered-window", ());
        gtk::glib::Propagation::Proceed
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // Embedded WebDriver server for GUI E2E testing (debug builds only —
    // never in production). See tests/e2e/ and AGENTS.md. Shadowing the
    // `builder` binding keeps this conditional registration warning-free in
    // non-wdio builds.
    #[cfg(feature = "wdio")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            // Grant asset-protocol access to the thumbnail cache directory so
            // the frontend can render generated thumbnails. Best effort — the
            // ensure_thumbnail command re-grants it on first use as well.
            if let Some(cache_dir) = dirs::cache_dir() {
                let thumbs_dir = crate::thumbnails::thumbnails_dir(&cache_dir);
                let _ = app.asset_protocol_scope().allow_directory(thumbs_dir, true);
            }
            // Linux: connect to the main window's native leave-notify-event
            // signal. The webview does not reliably fire pointer-leave events
            // when the pointer moves outside the window, so the frontend
            // listens for this signal instead — it hides the chrome instantly
            // when the pointer leaves the window. The frontend falls back to
            // DOM-level events on platforms without the native signal.
            #[cfg(target_os = "linux")]
            wire_pointer_leave(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::images::open_images,
            commands::images::scan_folder,
            commands::images::get_startup_paths,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::thumbnails::ensure_thumbnail,
            commands::window::load_window_state,
            commands::window::save_window_state,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_startup_paths_keeps_paths() {
        let args = vec![
            "/home/user/photos".to_string(),
            "/home/user/pic.jpg".to_string(),
        ];
        let paths = parse_startup_paths(args.into_iter());
        assert_eq!(paths, vec!["/home/user/photos", "/home/user/pic.jpg"]);
    }

    #[test]
    fn parse_startup_paths_ignores_flags() {
        let args = vec![
            "--help".to_string(),
            "/home/user/pic.jpg".to_string(),
            "-v".to_string(),
        ];
        let paths = parse_startup_paths(args.into_iter());
        assert_eq!(paths, vec!["/home/user/pic.jpg"]);
    }

    #[test]
    fn parse_startup_paths_handles_empty_input() {
        let paths = parse_startup_paths(Vec::<String>::new().into_iter());
        assert!(paths.is_empty());
    }

    #[test]
    fn image_item_serializes_camel_case() {
        let item = ImageItem {
            path: "/tmp/photo.jpg".to_string(),
            name: "photo.jpg".to_string(),
        };
        let json = serde_json::to_value(&item).expect("should serialize");
        assert_eq!(json["path"], "/tmp/photo.jpg");
        assert_eq!(json["name"], "photo.jpg");
    }
}
