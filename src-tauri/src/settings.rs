//! Pure settings model + persistence logic.
//!
//! Settings live as JSON in the app data directory (`<data_dir>/pictrain/
//! settings.json`). The model is pure and testable: [`load_settings`] merges
//! a (possibly partial or corrupt) file with the defaults, and
//! [`save_settings`] writes it back out.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// UI theme preference.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    Light,
    Dark,
    /// Follow the OS appearance. Unknown values fall back to this.
    #[serde(other)]
    #[default]
    System,
}

/// What the mouse wheel does while viewing an image.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum MouseWheelFunction {
    /// Wheel zooms in and out.
    Zoom,
    /// Wheel steps through the previous/next image. Unknown values fall back
    /// to this.
    #[serde(other)]
    #[default]
    NextPrevious,
}

/// Slideshow order.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SlideshowOrder {
    /// Play in a random order.
    Random,
    /// Play in list order. Unknown values fall back to this.
    #[serde(other)]
    #[default]
    Sequential,
}

/// Slideshow repeat behaviour.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SlideshowRepeat {
    /// Loop forever.
    Endless,
    /// Stop after the last image. Unknown values fall back to this.
    #[serde(other)]
    #[default]
    Once,
}

/// Slideshow settings (stored only — the frontend owns the engine).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SlideshowSettings {
    /// Time the image is shown after the transition is done, in seconds.
    pub interval: u64,
    /// Transition for the slideshow image swap: "simple" (default), "fade"
    /// or "slide". Stored as a string; the frontend (`mergeSettings`)
    /// validates the value against the known list.
    pub transition: String,
    /// Transition duration in seconds (the transition is excluded from the
    /// interval). Stored as a float; the frontend validates the range.
    pub transition_duration: f64,
    /// Order in which images are shown.
    pub order: SlideshowOrder,
    /// Whether the slideshow repeats.
    pub repeat: SlideshowRepeat,
}

impl Default for SlideshowSettings {
    fn default() -> Self {
        Self {
            interval: 5,
            transition: "simple".to_string(),
            transition_duration: 0.5,
            order: SlideshowOrder::Sequential,
            repeat: SlideshowRepeat::Once,
        }
    }
}

/// Folder handling settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderHandlingSettings {
    /// Include images in subfolders when scanning.
    pub recursive: bool,
    /// Replace the current list on drag & drop / open (instead of appending).
    pub replace: bool,
}

impl Default for FolderHandlingSettings {
    fn default() -> Self {
        Self {
            recursive: false,
            replace: true,
        }
    }
}

/// Application settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    /// UI theme.
    pub theme: Theme,
    /// Highlight color as `#rrggbb`.
    pub highlight_color: String,
    /// What the mouse wheel does while viewing an image.
    pub mouse_wheel_function: MouseWheelFunction,
    /// Restore window size, position and fullscreen state on launch
    /// (the backend applies this before the window is shown).
    pub restore_window_size_position: bool,
    /// Slideshow defaults (stored only for now).
    pub slideshow: SlideshowSettings,
    /// Folder handling defaults.
    pub folder_handling: FolderHandlingSettings,
    /// Keyboard shortcuts: command id -> list of normalized binding strings
    /// (e.g. `"ctrl+shift+f"`). Unknown command ids are kept for forward
    /// compatibility; the frontend is the authority on known commands and
    /// default bindings.
    pub shortcuts: HashMap<String, Vec<String>>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            highlight_color: "#3b82f6".to_string(),
            mouse_wheel_function: MouseWheelFunction::NextPrevious,
            restore_window_size_position: true,
            slideshow: SlideshowSettings::default(),
            folder_handling: FolderHandlingSettings::default(),
            shortcuts: HashMap::new(),
        }
    }
}

/// Returns the settings file path inside `data_dir`.
pub fn settings_path(data_dir: &Path) -> PathBuf {
    data_dir.join("pictrain").join("settings.json")
}

/// Loads settings from `path`, merging any missing fields with the defaults.
///
/// A missing or unreadable file, or a file that cannot be parsed, yields the
/// default settings. Unknown keys are ignored; unknown enum values fall back
/// to the catch-all variants.
pub fn load_settings(path: &Path) -> Settings {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Settings::default();
    };
    serde_json::from_str::<Settings>(&text).unwrap_or_default()
}

/// Saves `settings` to `path` as pretty-printed JSON, creating the parent
/// folder when needed.
pub fn save_settings(path: &Path, settings: &Settings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("cannot create settings folder {}: {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("cannot serialize settings: {e}"))?;
    std::fs::write(path, json).map_err(|e| format!("cannot write settings {}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn make_temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-settings-test-{tag}-{}-{}",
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
    fn defaults_are_documented_values() {
        let s = Settings::default();
        assert_eq!(s.theme, Theme::System);
        assert_eq!(s.highlight_color, "#3b82f6");
        assert_eq!(s.mouse_wheel_function, MouseWheelFunction::NextPrevious);
        assert!(s.restore_window_size_position);
        assert_eq!(s.slideshow.interval, 5);
        assert_eq!(s.slideshow.transition, "simple");
        assert!((s.slideshow.transition_duration - 0.5).abs() < f64::EPSILON);
        assert_eq!(s.slideshow.order, SlideshowOrder::Sequential);
        assert_eq!(s.slideshow.repeat, SlideshowRepeat::Once);
        assert!(!s.folder_handling.recursive);
        assert!(s.folder_handling.replace);
    }

    #[test]
    fn round_trip_preserves_all_fields() {
        let dir = make_temp_dir("roundtrip");
        let path = dir.join("settings.json");

        let mut settings = Settings {
            theme: Theme::Dark,
            highlight_color: "#ff5500".to_string(),
            mouse_wheel_function: MouseWheelFunction::Zoom,
            restore_window_size_position: false,
            ..Default::default()
        };
        settings.slideshow.interval = 12;
        settings.slideshow.transition_duration = 1.25;
        settings.slideshow.order = SlideshowOrder::Random;
        settings.slideshow.repeat = SlideshowRepeat::Endless;
        settings.folder_handling.recursive = true;
        settings.folder_handling.replace = false;

        save_settings(&path, &settings).expect("settings should save");
        let loaded = load_settings(&path);
        assert_eq!(loaded, settings);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_missing_file_yields_defaults() {
        let dir = make_temp_dir("missing");
        let path = dir.join("nope.json");
        assert_eq!(load_settings(&path), Settings::default());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_partial_file_merges_with_defaults() {
        let dir = make_temp_dir("partial");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"theme":"dark","slideshow":{"interval":30}}"#).expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::Dark);
        assert_eq!(loaded.slideshow.interval, 30);
        // Untouched fields keep their defaults.
        assert_eq!(loaded.highlight_color, "#3b82f6");
        assert_eq!(loaded.slideshow.order, SlideshowOrder::Sequential);
        assert!(loaded.folder_handling.replace);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_corrupt_file_yields_defaults() {
        let dir = make_temp_dir("corrupt");
        let path = dir.join("settings.json");
        fs::write(&path, "not json at all {{{").expect("write");

        assert_eq!(load_settings(&path), Settings::default());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unknown_enum_values_fall_back_to_defaults() {
        let dir = make_temp_dir("unknown");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"theme":"neon","mouseWheelFunction":"banana","slideshow":{"order":"shuffle","repeat":"forever"}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::System);
        assert_eq!(
            loaded.mouse_wheel_function,
            MouseWheelFunction::NextPrevious
        );
        assert_eq!(loaded.slideshow.order, SlideshowOrder::Sequential);
        assert_eq!(loaded.slideshow.repeat, SlideshowRepeat::Once);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn save_creates_parent_folders() {
        let dir = make_temp_dir("parent");
        let path = dir.join("nested").join("deep").join("settings.json");
        let settings = Settings::default();
        save_settings(&path, &settings).expect("settings should save");
        assert!(path.exists());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn shortcuts_default_to_empty_map() {
        let s = Settings::default();
        assert!(s.shortcuts.is_empty());
    }

    #[test]
    fn shortcuts_round_trip_preserves_bindings() {
        let dir = make_temp_dir("shortcuts-roundtrip");
        let path = dir.join("settings.json");

        let mut settings = Settings::default();
        settings.shortcuts.insert(
            "zoomIn".to_string(),
            vec!["ctrl+=".to_string(), "ctrl+shift+=".to_string()],
        );
        settings.shortcuts.insert(
            "toggleFullscreen".to_string(),
            vec!["ctrl+shift+f".to_string()],
        );

        save_settings(&path, &settings).expect("settings should save");
        let loaded = load_settings(&path);
        assert_eq!(loaded.shortcuts, settings.shortcuts);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn shortcuts_partial_merge_keeps_defaults_for_missing() {
        let dir = make_temp_dir("shortcuts-partial");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"theme":"dark","shortcuts":{"zoomIn":["ctrl+plus"]}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::Dark);
        assert_eq!(
            loaded.shortcuts.get("zoomIn"),
            Some(&vec!["ctrl+plus".to_string()])
        );
        // Untouched commands are not in the map (frontend supplies defaults).
        assert!(!loaded.shortcuts.contains_key("prev"));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn shortcuts_unbound_command_round_trips_as_empty_array() {
        let dir = make_temp_dir("shortcuts-unbound");
        let path = dir.join("settings.json");

        let mut settings = Settings::default();
        settings.shortcuts.insert("prev".to_string(), Vec::new());

        save_settings(&path, &settings).expect("settings should save");
        let loaded = load_settings(&path);
        assert_eq!(loaded.shortcuts.get("prev"), Some(&Vec::new()));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn settings_path_uses_pictrain_subfolder() {
        let path = settings_path(Path::new("/data"));
        assert_eq!(path, PathBuf::from("/data/pictrain/settings.json"));
    }
}
