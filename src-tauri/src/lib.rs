//! PicTrain application library.
//!
//! Contains the app entry point and the Tauri command surface. The frontend
//! talks to this through the image/settings commands below; all of the
//! logic lives in pure, unit-tested modules (`image_list`, `settings`).

mod commands;
pub(crate) mod image_list;
pub(crate) mod settings;

#[cfg(test)]
use image_list::ImageItem;

/// Extracts file-or-folder paths from CLI arguments.
///
/// Arguments that look like flags (start with `-`) are ignored; everything
/// else is treated as a path passed to the app. The executable path itself
/// is already skipped by the caller.
pub fn parse_startup_paths(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with('-')).collect()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    // Embedded WebDriver server for GUI E2E testing (debug builds only —
    // never in production). See tests/e2e/ and AGENTS.md.
    #[cfg(feature = "wdio")]
    {
        builder = builder.plugin(tauri_plugin_wdio_webdriver::init());
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            commands::images::open_images,
            commands::images::scan_folder,
            commands::images::get_startup_paths,
            commands::settings::get_settings,
            commands::settings::save_settings,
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
