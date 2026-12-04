//! Window size/position persistence.
//!
//! The window state is saved on close and restored on launch (when the
//! `restoreWindowSizePosition` setting is enabled). The state is stored as
//! JSON in the app data directory (`<data_dir>/pictrain/window.json`).
//! All values are physical pixels, as reported by the core window API.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// Physical size and outer position of the window.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowState {
    /// Physical width in pixels.
    pub width: u32,
    /// Physical height in pixels.
    pub height: u32,
    /// Physical outer position X in pixels.
    pub x: i32,
    /// Physical outer position Y in pixels.
    pub y: i32,
}

/// Returns the window state file path inside `data_dir`.
pub fn window_state_path(data_dir: &Path) -> PathBuf {
    data_dir.join("pictrain").join("window.json")
}

/// Loads the window state from `path`.
///
/// Returns `None` when the file is missing or cannot be parsed. Coordinates
/// are sanitized: negative sizes are rejected.
pub fn load_window_state(path: &Path) -> Option<WindowState> {
    let text = std::fs::read_to_string(path).ok()?;
    let state: WindowState = serde_json::from_str(&text).ok()?;
    if state.width == 0 || state.height == 0 {
        return None;
    }
    Some(state)
}

/// Saves `state` to `path` as pretty-printed JSON, creating the parent
/// folder when needed.
pub fn save_window_state(path: &Path, state: &WindowState) -> Result<(), String> {
    if state.width == 0 || state.height == 0 {
        return Err("invalid window state: width and height must be > 0".to_string());
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| {
            format!(
                "cannot create window state folder {}: {e}",
                parent.display()
            )
        })?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("cannot serialize window state: {e}"))?;
    std::fs::write(path, json)
        .map_err(|e| format!("cannot write window state {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-window-test-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        fs::create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    #[test]
    fn window_state_path_uses_pictrain_subfolder() {
        let path = window_state_path(Path::new("/data"));
        assert_eq!(path, PathBuf::from("/data/pictrain/window.json"));
    }

    #[test]
    fn round_trip_preserves_all_fields() {
        let dir = make_temp_dir("roundtrip");
        let path = dir.join("window.json");

        let state = WindowState {
            width: 1280,
            height: 800,
            x: 100,
            y: 50,
        };
        save_window_state(&path, &state).expect("state should save");
        assert_eq!(load_window_state(&path), Some(state));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn negative_position_round_trips() {
        let dir = make_temp_dir("negative");
        let path = dir.join("window.json");

        let state = WindowState {
            width: 1280,
            height: 800,
            x: -300,
            y: -100,
        };
        save_window_state(&path, &state).expect("state should save");
        assert_eq!(load_window_state(&path), Some(state));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_missing_file_returns_none() {
        let dir = make_temp_dir("missing");
        let path = dir.join("nope.json");
        assert_eq!(load_window_state(&path), None);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_corrupt_file_returns_none() {
        let dir = make_temp_dir("corrupt");
        let path = dir.join("window.json");
        fs::write(&path, "not json {{{").expect("write");
        assert_eq!(load_window_state(&path), None);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_rejects_zero_size() {
        let dir = make_temp_dir("zero");
        let path = dir.join("window.json");
        fs::write(&path, r#"{"width":0,"height":800,"x":0,"y":0}"#).expect("write");
        assert_eq!(load_window_state(&path), None);
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn save_rejects_zero_size() {
        let dir = make_temp_dir("badsave");
        let path = dir.join("window.json");
        let state = WindowState {
            width: 0,
            height: 800,
            x: 0,
            y: 0,
        };
        let err = save_window_state(&path, &state).unwrap_err();
        assert!(err.contains("width"), "unexpected error: {err}");
        assert!(!path.exists());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn save_creates_parent_folders() {
        let dir = make_temp_dir("parent");
        let path = dir.join("nested").join("deep").join("window.json");
        let state = WindowState {
            width: 1280,
            height: 800,
            x: 0,
            y: 0,
        };
        save_window_state(&path, &state).expect("state should save");
        assert!(path.exists());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn serializes_camel_case() {
        let state = WindowState {
            width: 1280,
            height: 800,
            x: 10,
            y: 20,
        };
        let json = serde_json::to_value(state).expect("should serialize");
        assert_eq!(json["width"], 1280);
        assert_eq!(json["height"], 800);
        assert_eq!(json["x"], 10);
        assert_eq!(json["y"], 20);
    }
}
