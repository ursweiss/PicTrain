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

/// Where a zoom operation is anchored.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ZoomAnchor {
    /// Anchor the zoom on the center of the stage (the window).
    Center,
    /// Keep the content point under the pointer fixed. Unknown values fall back
    /// to this (the default).
    #[serde(other)]
    #[default]
    Mouse,
}

/// Modifier key held while scrolling to switch the wheel function to its opposite.
/// The values are literal modifier keys (PT-38): `ctrl` matches the Ctrl key
/// only, `meta` the Cmd key (macOS — the Super/Win key elsewhere, though the
/// option is only offered on macOS in the UI).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MouseWheelModifier {
    /// Hold Shift while scrolling to switch the wheel function. Unknown values fall back to Ctrl (the catch-all).
    Shift,
    /// Hold Alt while scrolling to switch the wheel function. Unknown values fall back to Ctrl (the catch-all).
    Alt,
    /// Hold Cmd (macOS) / the Super key while scrolling to switch the wheel function (PT-38).
    /// Only offered on macOS; elsewhere it is reachable only via a settings
    /// file copied from a Mac.
    Meta,
    /// Hold Ctrl while scrolling to switch the wheel function. Also the catch-all
    /// for unknown values and the default off macOS — on macOS the default is
    /// `Meta` (see `default_mouse_wheel_modifier`).
    #[serde(other)]
    #[default]
    Ctrl,
}

/// The default wheel modifier for a missing field (PT-38): Cmd on macOS —
/// where the pre-PT-38 folded "primary modifier" made Cmd the effective
/// default — and Ctrl everywhere else.
fn default_mouse_wheel_modifier() -> MouseWheelModifier {
    if cfg!(target_os = "macos") {
        MouseWheelModifier::Meta
    } else {
        MouseWheelModifier::Ctrl
    }
}

/// What happens when a navigation key is held (OS key repeat fires ~30 events/s —
/// far faster than images load). The frontend owns the behavior; the backend
/// only stores the choice.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HoldNavigation {
    /// Repeats always navigate (the legacy behavior) — the viewer skips
    /// images until the key is released; the chrome shows during the hold.
    Skip,
    /// Drop repeat events while an image is loading — navigation advances at
    /// the load rate and every image actually displays. Unknown values fall
    /// back to this (the default).
    #[serde(other)]
    #[default]
    Load,
}

/// Automatic update-check cadence (`updateCheckInterval`, PT-5). The frontend
/// owns the timer and the manual check; the backend only stores the choice.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdateCheckInterval {
    /// Never check automatically (the manual "Check for updates" button
    /// still works).
    Off,
    Daily,
    /// Check once a week. Default — unknown values fall back to this.
    #[serde(other)]
    #[default]
    Weekly,
}

/// Update release channel (`updateChannel`, PT-54). The frontend owns the
/// check behavior (the pre-release channel discovers the newest published
/// release via the GitHub releases API); the backend only stores the choice.
/// camelCase renames — the wire values are the frontend's settings values
/// (`"stable"` / `"preRelease"`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum UpdateChannel {
    /// Also receives release candidates (RCs): newest published release of
    /// any kind, discovered at check time.
    PreRelease,
    /// Final releases only — the "latest" endpoint (GitHub excludes
    /// pre-releases from it). Default — unknown values fall back to this.
    #[serde(other)]
    #[default]
    Stable,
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

/// What to open around a single image — and whether folder scans include
/// subfolders (`folderHandling.expandMode`, PT-14).
///
/// Replaces the former `folderHandling.recursive` boolean; the legacy field is
/// simply dropped when old settings files load (serde ignores unknown keys —
/// there is no migration, and the mode starts at its default `never`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ExpandMode {
    /// Expand a single image to all images in its folder (non-recursive);
    /// folders open non-recursively.
    Always,
    /// Like [`ExpandMode::Always`], but including subfolders; folder opens
    /// scan subfolders too.
    AlwaysRecursive,
    /// Ask per single-image open (No / Yes / Yes (recursive)); folder opens
    /// stay non-recursive.
    Ask,
    /// Open exactly what was opened: a single image stays alone, folders are
    /// scanned non-recursively. Unknown values fall back to this.
    #[serde(other)]
    #[default]
    Never,
}

/// Folder handling settings.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderHandlingSettings {
    /// What to open around a single image (and whether folder scans are
    /// recursive — only [`ExpandMode::AlwaysRecursive`]).
    pub expand_mode: ExpandMode,
    /// Replace the current list on drag & drop / open (instead of appending).
    pub replace: bool,
}

impl Default for FolderHandlingSettings {
    fn default() -> Self {
        Self {
            expand_mode: ExpandMode::Never,
            replace: true,
        }
    }
}

/// Cache cleanup policy mode (`cachePolicy.mode`).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CachePolicyMode {
    /// Keep a bounded disk cache during the session and delete everything on exit.
    OnExit,
    /// Never write to disk: thumbnails are generated in memory.
    NeverCache,
    /// Keep a bounded disk cache (age + size limits). Default — fastest.
    /// Unknown values fall back to this (catch-all, same pattern as Theme).
    #[serde(other)]
    #[default]
    Limited,
}

/// Age/size limits for the thumbnail cache folder. `None` means
/// unlimited; at least one of the two must be set in modes that use limits.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct FolderCachePolicy {
    /// Maximum cache-file age in hours before the file is deleted (None = unlimited).
    pub max_age_hours: Option<u64>,
    /// Maximum total folder size in bytes before the oldest files are evicted (None = unlimited).
    pub max_size_bytes: Option<u64>,
}

impl Default for FolderCachePolicy {
    fn default() -> Self {
        Self {
            max_age_hours: Some(168),                // 7 days
            max_size_bytes: Some(256 * 1024 * 1024), // 256 MiB
        }
    }
}

impl FolderCachePolicy {
    /// Whether at least one positive limit is set (required in modes that use limits).
    pub fn has_limit(&self) -> bool {
        self.max_age_hours.map(|h| h > 0).unwrap_or(false)
            || self.max_size_bytes.map(|b| b > 0).unwrap_or(false)
    }
}

/// Cache cleanup policy: one mode plus per-folder limits (used in the limited/onExit modes).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct CachePolicy {
    /// The cleanup mode. Unknown values fall back to the default (`limited`).
    #[serde(default)]
    pub mode: CachePolicyMode,
    /// Thumbnail cache limits. Ignored in neverCache mode (still stored).
    pub thumbnails: FolderCachePolicy,
    /// Full-size transcode cache limits (HEIC viewing copies, PT-23).
    /// Ignored in neverCache mode (still stored). Settings files written
    /// before PT-23 lack this field — serde's struct-level `default`
    /// fills it in from `FolderCachePolicy::default()`.
    pub full: FolderCachePolicy,
}

impl Default for CachePolicy {
    fn default() -> Self {
        Self {
            mode: CachePolicyMode::Limited,
            thumbnails: FolderCachePolicy::default(),
            full: FolderCachePolicy::default(),
        }
    }
}

impl CachePolicy {
    /// Whether this mode uses the age/size limits. `neverCache` ignores them
    /// (nothing is written to disk, so there is nothing to bound).
    pub fn uses_limits(&self) -> bool {
        self.mode != CachePolicyMode::NeverCache
    }

    /// Fills a missing/invalid folder policy with the defaults for modes that use limits.
    pub fn normalized(self) -> Self {
        if !self.uses_limits() {
            return self; // limits are ignored in neverCache mode — keep the stored values
        }
        let mut out = self;
        if !out.thumbnails.has_limit() {
            out.thumbnails = FolderCachePolicy::default();
        }
        if !out.full.has_limit() {
            out.full = FolderCachePolicy::default();
        }
        out
    }

    /// Validates the policy for saving: modes that use limits require at least one limit per folder.
    pub fn validate(&self) -> Result<(), String> {
        if !self.uses_limits() {
            return Ok(());
        }
        if !self.thumbnails.has_limit() {
            return Err("cache policy: set an age or size limit for the thumbnails cache (or switch to never cache)".to_string());
        }
        if !self.full.has_limit() {
            return Err("cache policy: set an age or size limit for the full-image cache (or switch to never cache)".to_string());
        }
        Ok(())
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
    /// Where a zoom operation is anchored (pointer or stage center). The
    /// frontend owns validation; the backend only guarantees structural
    /// validity. Unknown/invalid values fall back to `mouse` via serde's
    /// struct-level `default`.
    pub zoom_anchor: ZoomAnchor,
    /// Small keyboard-pan step in pixels (Ctrl+Arrows). The frontend owns
    /// validation (bounds and default); the backend only guarantees structural
    /// validity. Unknown/invalid values fall back to the default via serde's
    /// struct-level `default`.
    pub pan_step_small: u32,
    /// Large keyboard-pan step in pixels (Shift+Arrows). Unknown/invalid
    /// values fall back to the default via serde's struct-level `default`.
    pub pan_step_large: u32,
    /// Modifier key held while scrolling to switch the wheel function to its opposite.
    /// The frontend owns validation; the backend only guarantees structural validity. A missing
    /// field falls back to the platform default (`Meta` on macOS, `Ctrl` elsewhere — PT-38);
    /// unknown values fall back to `Ctrl` via the enum's `#[serde(other)]` catch-all.
    #[serde(default = "default_mouse_wheel_modifier")]
    pub mouse_wheel_modifier: MouseWheelModifier,
    /// Restore window size, position and fullscreen state on launch
    /// (the backend applies this before the window is shown).
    pub restore_window_size_position: bool,
    /// How long the overlay (activity bar, arrows, thumbnail strip, bottom
    /// bar) stays visible after the last pointer move, in whole seconds.
    /// `0` means "never hide" — the chrome stays visible after every pointer
    /// move. The frontend owns validation (bounds and default); the backend
    /// only guarantees structural validity. Unknown/invalid values fall back
    /// to the default (2 s) via serde's struct-level `default`.
    pub hide_overlay_after_seconds: u64,
    /// When on (default), the overlay chrome stays visible while the pointer
    /// hovers any of its elements (activity bar, arrows, topbar, bottom bar);
    /// the hide timer only runs when the pointer is outside them. Never applies
    /// in slideshow mode — there the pill always hides after the set time.
    /// The frontend owns validation (default + bounds); the backend only
    /// guarantees structural validity. Unknown/invalid values fall back to the
    /// default via serde's struct-level `default`.
    pub hold_overlay_while_hovered: bool,
    /// What happens when a navigation key is held (PT-26): "load" (default —
    /// repeat events are dropped while an image loads, so navigation advances
    /// at the load rate and no image is skipped) or "skip" (repeats always
    /// navigate — the legacy behavior). The frontend owns validation; the
    /// backend only guarantees structural validity. Unknown/invalid values
    /// fall back to `load` via serde's struct-level `default`.
    pub hold_navigation: HoldNavigation,
    /// Slideshow defaults (stored only for now).
    pub slideshow: SlideshowSettings,
    /// Folder handling defaults.
    pub folder_handling: FolderHandlingSettings,
    /// Cache cleanup policy (mode + per-folder age/size limits).
    pub cache_policy: CachePolicy,
    /// Keyboard shortcuts: command id -> list of normalized binding strings
    /// (e.g. `"ctrl+shift+f"`). Keys on the normal keyboard use single-char or
    /// named tokens; NumPad keys carry `numpad`-prefixed tokens (e.g.
    /// `"numpad1"`) so they are distinguishable from top-row keys. Unknown
    /// command ids are kept for forward compatibility; the frontend is the
    /// authority on known commands and default bindings.
    pub shortcuts: HashMap<String, Vec<String>>,
    /// Automatic update-check cadence (PT-5). The frontend owns the timer;
    /// the backend only stores the choice. Unknown values fall back to
    /// `weekly` via serde's struct-level `default`.
    pub update_check_interval: UpdateCheckInterval,
    /// Update release channel (PT-54): `stable` (final releases only — the
    /// default) or `preRelease` (also release candidates). The frontend owns
    /// the check behavior; the backend only stores the choice. Unknown values
    /// fall back to `stable` via serde's struct-level `default`.
    pub update_channel: UpdateChannel,
    /// Epoch milliseconds of the last *successful* update check (PT-5) — the
    /// frontend scheduler's input; `None` means never checked successfully.
    /// The frontend owns validation; the backend only guarantees structural
    /// validity.
    pub last_update_check_at: Option<u64>,
    /// Whether the user acknowledged the macOS update warning (PT-5, plan
    /// decision D2): macOS in-place updates stay gated until this is true —
    /// the frontend enforces the gate in the update service, the backend
    /// only persists the flag.
    pub macos_updates_acknowledged: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: Theme::System,
            highlight_color: "#d97706".to_string(),
            mouse_wheel_function: MouseWheelFunction::NextPrevious,
            zoom_anchor: ZoomAnchor::Mouse,
            pan_step_small: 250,
            pan_step_large: 500,
            mouse_wheel_modifier: MouseWheelModifier::Ctrl,
            restore_window_size_position: true,
            hide_overlay_after_seconds: 2,
            hold_overlay_while_hovered: true,
            hold_navigation: HoldNavigation::Load,
            slideshow: SlideshowSettings::default(),
            folder_handling: FolderHandlingSettings::default(),
            cache_policy: CachePolicy::default(),
            shortcuts: HashMap::new(),
            update_check_interval: UpdateCheckInterval::Weekly,
            update_channel: UpdateChannel::Stable,
            last_update_check_at: None,
            macos_updates_acknowledged: false,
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
    let mut settings = serde_json::from_str::<Settings>(&text).unwrap_or_default();
    let cache_policy = settings.cache_policy.clone().normalized();
    settings.cache_policy = cache_policy;
    settings
}

/// Saves `settings` to `path` as pretty-printed JSON, creating the parent
/// folder when needed.
pub fn save_settings(path: &Path, settings: &Settings) -> Result<(), String> {
    settings.cache_policy.validate()?;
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
        assert_eq!(s.highlight_color, "#d97706");
        assert_eq!(s.mouse_wheel_function, MouseWheelFunction::NextPrevious);
        assert!(s.restore_window_size_position);
        assert_eq!(s.hide_overlay_after_seconds, 2);
        assert!(s.hold_overlay_while_hovered);
        assert!(matches!(s.zoom_anchor, ZoomAnchor::Mouse));
        assert_eq!(s.pan_step_small, 250);
        assert_eq!(s.pan_step_large, 500);
        assert!(matches!(s.mouse_wheel_modifier, MouseWheelModifier::Ctrl));
        assert_eq!(s.slideshow.interval, 5);
        assert_eq!(s.slideshow.transition, "simple");
        assert!((s.slideshow.transition_duration - 0.5).abs() < f64::EPSILON);
        assert_eq!(s.slideshow.order, SlideshowOrder::Sequential);
        assert_eq!(s.slideshow.repeat, SlideshowRepeat::Once);
        assert!(matches!(s.folder_handling.expand_mode, ExpandMode::Never));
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
        settings.hide_overlay_after_seconds = 12;
        settings.hold_overlay_while_hovered = false;
        settings.folder_handling.expand_mode = ExpandMode::AlwaysRecursive;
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
        assert_eq!(loaded.highlight_color, "#d97706");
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
    fn legacy_recursive_field_is_ignored_without_migration() {
        // Older versions stored `folderHandling.recursive`; PT-14 replaced it
        // with `expandMode`. There is deliberately no migration (F6): serde
        // drops the unknown legacy key and the new field starts at its
        // default — the unrelated sibling field still merges normally.
        let dir = make_temp_dir("legacy-recursive");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"folderHandling":{"recursive":true,"replace":false}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert!(matches!(
            loaded.folder_handling.expand_mode,
            ExpandMode::Never
        ));
        assert!(!loaded.folder_handling.replace);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn folder_handling_serializes_expand_mode_without_recursive() {
        let dir = make_temp_dir("folder-shape");
        let path = dir.join("settings.json");
        let settings = Settings {
            folder_handling: FolderHandlingSettings {
                expand_mode: ExpandMode::AlwaysRecursive,
                replace: false,
            },
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");

        let json = fs::read_to_string(&path).expect("read");
        assert!(
            json.contains("\"expandMode\": \"always-recursive\""),
            "camelCase key with kebab-case value expected: {json}"
        );
        assert!(
            !json.contains("\"recursive\""),
            "the legacy field must not be written: {json}"
        );
        assert_eq!(load_settings(&path), settings);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn unknown_enum_values_fall_back_to_defaults() {
        let dir = make_temp_dir("unknown");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"theme":"neon","mouseWheelFunction":"banana","zoomAnchor":"diagonal","mouseWheelModifier":"scrolllock","holdNavigation":"turbo","slideshow":{"order":"shuffle","repeat":"forever"},"folderHandling":{"expandMode":"sometimes"}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::System);
        assert!(matches!(
            loaded.folder_handling.expand_mode,
            ExpandMode::Never
        ));
        assert_eq!(
            loaded.mouse_wheel_function,
            MouseWheelFunction::NextPrevious
        );
        assert!(matches!(loaded.zoom_anchor, ZoomAnchor::Mouse));
        assert!(matches!(
            loaded.mouse_wheel_modifier,
            MouseWheelModifier::Ctrl
        ));
        assert!(matches!(loaded.hold_navigation, HoldNavigation::Load));
        assert_eq!(loaded.slideshow.order, SlideshowOrder::Sequential);
        assert_eq!(loaded.slideshow.repeat, SlideshowRepeat::Once);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn hold_navigation_defaults_to_load_and_persists_skip() {
        let dir = make_temp_dir("hold-nav");
        let path = dir.join("settings.json");

        // Default: load — and a settings file without the field keeps it.
        assert!(matches!(HoldNavigation::default(), HoldNavigation::Load));
        let loaded = load_settings(&path); // missing file → defaults
        assert!(matches!(loaded.hold_navigation, HoldNavigation::Load));

        // An old settings file without holdNavigation falls back to the default.
        fs::write(&path, r#"{"theme":"dark"}"#).expect("write");
        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::Dark);
        assert!(matches!(loaded.hold_navigation, HoldNavigation::Load));

        // skip round-trips through save/load.
        let settings = Settings {
            hold_navigation: HoldNavigation::Skip,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let loaded = load_settings(&path);
        assert!(matches!(loaded.hold_navigation, HoldNavigation::Skip));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn mouse_wheel_modifier_meta_round_trips() {
        let dir = make_temp_dir("wheel-modifier-meta");
        let path = dir.join("settings.json");

        // "meta" (Cmd — PT-38) parses from a settings file…
        fs::write(&path, r#"{"mouseWheelModifier":"meta"}"#).expect("write");
        let loaded = load_settings(&path);
        assert!(matches!(
            loaded.mouse_wheel_modifier,
            MouseWheelModifier::Meta
        ));

        // …and round-trips through save/load.
        let settings = Settings {
            mouse_wheel_modifier: MouseWheelModifier::Meta,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let loaded = load_settings(&path);
        assert!(matches!(
            loaded.mouse_wheel_modifier,
            MouseWheelModifier::Meta
        ));

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_mouse_wheel_modifier_uses_the_platform_default() {
        let dir = make_temp_dir("wheel-modifier-default");
        let path = dir.join("settings.json");

        // A settings file without the field gets the platform default: Cmd on
        // macOS (the pre-PT-38 effective default, via the folded primary
        // modifier), Ctrl everywhere else.
        fs::write(&path, r#"{"theme":"dark"}"#).expect("write");
        let loaded = load_settings(&path);
        if cfg!(target_os = "macos") {
            assert!(matches!(
                loaded.mouse_wheel_modifier,
                MouseWheelModifier::Meta
            ));
        } else {
            assert!(matches!(
                loaded.mouse_wheel_modifier,
                MouseWheelModifier::Ctrl
            ));
        }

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
    fn hide_overlay_after_seconds_round_trips_and_merges() {
        let dir = make_temp_dir("hide-overlay");
        let path = dir.join("settings.json");

        // Partial file: the field is kept, missing fields keep their defaults.
        fs::write(&path, r#"{"hideOverlayAfterSeconds": 7}"#).expect("write");
        let loaded = load_settings(&path);
        assert_eq!(loaded.hide_overlay_after_seconds, 7);
        assert_eq!(loaded.theme, Theme::System); // untouched fields keep defaults

        // Round trip through save/load preserves it (serialized camelCase).
        let settings = Settings {
            hide_overlay_after_seconds: 12,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let json = fs::read_to_string(&path).expect("read");
        assert!(
            json.contains("\"hideOverlayAfterSeconds\": 12"),
            "camelCase key expected: {json}"
        );
        assert_eq!(load_settings(&path), settings);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn hold_overlay_while_hovered_round_trips_and_merges() {
        let dir = make_temp_dir("hold-hover");
        let path = dir.join("settings.json");

        // Partial file: the field is kept, missing fields keep their defaults.
        fs::write(&path, r#"{"holdOverlayWhileHovered": false}"#).expect("write");
        let loaded = load_settings(&path);
        assert!(!loaded.hold_overlay_while_hovered);
        assert!(loaded.restore_window_size_position); // untouched fields keep defaults

        // Round trip through save/load preserves it (serialized camelCase).
        let settings = Settings {
            hold_overlay_while_hovered: false,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let json = fs::read_to_string(&path).expect("read");
        assert!(
            json.contains("\"holdOverlayWhileHovered\": false"),
            "camelCase key expected: {json}"
        );
        assert_eq!(load_settings(&path), settings);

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
    fn cache_policy_defaults_are_documented_values() {
        let s = Settings::default();
        assert_eq!(s.cache_policy.mode, CachePolicyMode::Limited);
        let folder = &s.cache_policy.thumbnails;
        assert_eq!(folder.max_age_hours, Some(168));
        assert_eq!(folder.max_size_bytes, Some(256 * 1024 * 1024));
        // The full-size transcode cache (PT-23) defaults the same way.
        assert_eq!(s.cache_policy.full, FolderCachePolicy::default());
    }

    #[test]
    fn cache_policy_round_trip_preserves_all_fields() {
        let dir = make_temp_dir("cache-roundtrip");
        let path = dir.join("settings.json");

        let settings = Settings {
            cache_policy: CachePolicy {
                mode: CachePolicyMode::OnExit,
                thumbnails: FolderCachePolicy {
                    max_age_hours: Some(24),
                    max_size_bytes: None, // unlimited size with a 1-day age limit
                },
                full: FolderCachePolicy {
                    max_age_hours: Some(48),
                    max_size_bytes: Some(512 * 1024 * 1024),
                },
            },
            ..Default::default()
        };

        save_settings(&path, &settings).expect("settings should save");
        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy, settings.cache_policy);
        // Serialized in camelCase for the frontend.
        let json = fs::read_to_string(&path).expect("json should be readable");
        assert!(
            json.contains("\"cachePolicy\""),
            "camelCase key expected: {json}"
        );
        assert!(
            json.contains("\"maxAgeHours\": 24"),
            "camelCase age field expected: {json}"
        );
        assert!(json.contains("\"onExit\""), "mode expected: {json}");

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_old_file_with_previews_field_still_loads() {
        // Older versions stored a `previews` folder policy — the field no longer
        // exists, but serde ignores unknown fields and loading must not fail.
        let dir = make_temp_dir("cache-old-field");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"cachePolicy":{"mode":"limited","thumbnails":{"maxAgeHours":24},"previews":{"maxAgeHours":12}}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy.mode, CachePolicyMode::Limited);
        assert_eq!(loaded.cache_policy.thumbnails.max_age_hours, Some(24));
        assert!(loaded.cache_policy.thumbnails.has_limit());
        // A settings file without the PT-23 `full` field loads with the default.
        assert_eq!(loaded.cache_policy.full, FolderCachePolicy::default());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_partial_file_merges_with_defaults() {
        let dir = make_temp_dir("cache-partial");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"cachePolicy":{"mode":"neverCache"}}"#).expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy.mode, CachePolicyMode::NeverCache);
        // Missing folders fall back to the default folder policy.
        assert_eq!(loaded.cache_policy.thumbnails, FolderCachePolicy::default());
        assert_eq!(loaded.cache_policy.full, FolderCachePolicy::default());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_invalid_folder_falls_back_to_defaults() {
        let dir = make_temp_dir("cache-invalid");
        let path = dir.join("settings.json");
        // Both limits unlimited in a mode that uses limits: invalid on disk.
        fs::write(
            &path,
            r#"{"cachePolicy":{"mode":"limited","thumbnails":{"maxAgeHours":null,"maxSizeBytes":null}}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy.mode, CachePolicyMode::Limited);
        // The invalid thumbnails folder is replaced with the default policy.
        assert_eq!(loaded.cache_policy.thumbnails, FolderCachePolicy::default());
        assert!(loaded.cache_policy.thumbnails.has_limit());
        // The missing `full` folder policy falls back to the default too.
        assert_eq!(loaded.cache_policy.full, FolderCachePolicy::default());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_never_cache_keeps_stored_limits() {
        let dir = make_temp_dir("cache-never-keeps");
        let path = dir.join("settings.json");
        fs::write(
            &path,
            r#"{"cachePolicy":{"mode":"neverCache","thumbnails":{"maxAgeHours":null,"maxSizeBytes":null}}}"#,
        )
        .expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy.mode, CachePolicyMode::NeverCache);
        // Limits are ignored in neverCache mode but the stored values survive.
        assert_eq!(
            loaded.cache_policy.thumbnails,
            FolderCachePolicy {
                max_age_hours: None,
                max_size_bytes: None
            }
        );
        // The unstored `full` policy takes the default (kept as-is in neverCache).
        assert_eq!(loaded.cache_policy.full, FolderCachePolicy::default());

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_unknown_mode_falls_back_to_limited() {
        let dir = make_temp_dir("cache-unknown");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"cachePolicy":{"mode":"banana"}}"#).expect("write");

        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy.mode, CachePolicyMode::Limited);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn cache_policy_validation_rejects_missing_limits() {
        let settings = Settings {
            cache_policy: CachePolicy {
                mode: CachePolicyMode::OnExit,
                thumbnails: FolderCachePolicy {
                    max_age_hours: None,
                    max_size_bytes: None,
                },
                full: FolderCachePolicy::default(),
            },
            ..Default::default()
        };
        let path = make_temp_dir("cache-validate").join("settings.json");
        let err = save_settings(&path, &settings)
            .expect_err("a mode using limits needs a limit per folder");
        assert!(err.contains("thumbnails cache"), "unexpected error: {err}");
    }

    #[test]
    fn cache_policy_validation_rejects_missing_full_limits() {
        let settings = Settings {
            cache_policy: CachePolicy {
                mode: CachePolicyMode::Limited,
                thumbnails: FolderCachePolicy::default(),
                full: FolderCachePolicy {
                    max_age_hours: None,
                    max_size_bytes: None,
                },
            },
            ..Default::default()
        };
        let path = make_temp_dir("cache-validate-full").join("settings.json");
        let err = save_settings(&path, &settings)
            .expect_err("the full-image cache needs a limit in limited mode");
        assert!(err.contains("full-image cache"), "unexpected error: {err}");
    }

    #[test]
    fn cache_policy_validation_accepts_unlimited_in_never_cache() {
        let dir = make_temp_dir("cache-validate-never");
        let path = dir.join("settings.json");
        let settings = Settings {
            cache_policy: CachePolicy {
                mode: CachePolicyMode::NeverCache,
                thumbnails: FolderCachePolicy {
                    max_age_hours: None,
                    max_size_bytes: None,
                },
                full: FolderCachePolicy {
                    max_age_hours: None,
                    max_size_bytes: None,
                },
            },
            ..Default::default()
        };

        save_settings(&path, &settings).expect("neverCache mode needs no limits");
        let loaded = load_settings(&path);
        assert_eq!(loaded.cache_policy, settings.cache_policy);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn settings_path_uses_pictrain_subfolder() {
        let path = settings_path(Path::new("/data"));
        assert_eq!(path, PathBuf::from("/data/pictrain/settings.json"));
    }

    #[test]
    fn update_fields_default_to_documented_values() {
        let s = Settings::default();
        assert!(matches!(
            s.update_check_interval,
            UpdateCheckInterval::Weekly
        ));
        assert!(matches!(s.update_channel, UpdateChannel::Stable));
        assert_eq!(s.last_update_check_at, None);
        assert!(!s.macos_updates_acknowledged);
    }

    #[test]
    fn update_fields_round_trip_and_merge() {
        let dir = make_temp_dir("update-fields");
        let path = dir.join("settings.json");

        // Partial file: the update fields merge, untouched fields keep defaults.
        fs::write(
            &path,
            r#"{"updateCheckInterval":"daily","lastUpdateCheckAt":1734652800000,"macosUpdatesAcknowledged":true}"#,
        )
        .expect("write");
        let loaded = load_settings(&path);
        assert!(matches!(
            loaded.update_check_interval,
            UpdateCheckInterval::Daily
        ));
        assert_eq!(loaded.last_update_check_at, Some(1734652800000));
        assert!(loaded.macos_updates_acknowledged);
        assert_eq!(loaded.theme, Theme::System);

        // Round trip through save/load preserves the values (camelCase keys).
        let settings = Settings {
            update_check_interval: UpdateCheckInterval::Off,
            last_update_check_at: Some(42),
            macos_updates_acknowledged: true,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let json = fs::read_to_string(&path).expect("read");
        assert!(
            json.contains("\"updateCheckInterval\": \"off\""),
            "camelCase key expected: {json}"
        );
        assert!(
            json.contains("\"lastUpdateCheckAt\": 42"),
            "camelCase key expected: {json}"
        );
        assert_eq!(load_settings(&path), settings);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn update_check_interval_unknown_falls_back_to_weekly() {
        let dir = make_temp_dir("update-interval");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"updateCheckInterval":"hourly"}"#).expect("write");
        let loaded = load_settings(&path);
        assert!(matches!(
            loaded.update_check_interval,
            UpdateCheckInterval::Weekly
        ));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn update_channel_round_trips_and_falls_back_to_stable() {
        let dir = make_temp_dir("update-channel");
        let path = dir.join("settings.json");

        // Default: stable.
        assert_eq!(Settings::default().update_channel, UpdateChannel::Stable);

        // "preRelease" round-trips through save/load as the camelCase value
        // (the frontend's settings vocabulary — not "prerelease").
        let settings = Settings {
            update_channel: UpdateChannel::PreRelease,
            ..Default::default()
        };
        save_settings(&path, &settings).expect("save");
        let json = fs::read_to_string(&path).expect("read");
        assert!(
            json.contains("\"updateChannel\": \"preRelease\""),
            "camelCase value expected: {json}"
        );
        assert_eq!(load_settings(&path), settings);

        // Unknown values fall back to stable.
        fs::write(&path, r#"{"updateChannel":"beta"}"#).expect("write");
        assert_eq!(load_settings(&path).update_channel, UpdateChannel::Stable);

        // Old files without the field keep the default; unrelated fields merge.
        fs::write(&path, r#"{"theme":"dark"}"#).expect("write");
        let loaded = load_settings(&path);
        assert_eq!(loaded.update_channel, UpdateChannel::Stable);
        assert_eq!(loaded.theme, Theme::Dark);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn update_fields_old_file_without_them_keeps_defaults() {
        // Settings written before PT-5 lack the update fields — the struct
        // level serde `default` fills them in; unrelated fields still merge.
        let dir = make_temp_dir("update-missing");
        let path = dir.join("settings.json");
        fs::write(&path, r#"{"theme":"dark"}"#).expect("write");
        let loaded = load_settings(&path);
        assert_eq!(loaded.theme, Theme::Dark);
        assert!(matches!(
            loaded.update_check_interval,
            UpdateCheckInterval::Weekly
        ));
        assert_eq!(loaded.last_update_check_at, None);
        assert!(!loaded.macos_updates_acknowledged);
        fs::remove_dir_all(&dir).ok();
    }
}
