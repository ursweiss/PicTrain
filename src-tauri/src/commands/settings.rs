//! Settings Tauri commands: thin wrappers over the pure settings logic.

use crate::settings::{load_settings, save_settings as save_to_disk, settings_path, Settings};

/// Returns the current settings (with defaults for missing fields).
#[tauri::command]
pub fn get_settings() -> Result<Settings, String> {
    let data_dir = dirs::data_dir().ok_or_else(|| "no app data directory found".to_string())?;
    Ok(load_settings(&settings_path(&data_dir)))
}

/// Persists `settings` to the app data directory.
#[tauri::command]
pub fn save_settings(settings: Settings) -> Result<(), String> {
    let data_dir = dirs::data_dir().ok_or_else(|| "no app data directory found".to_string())?;
    save_to_disk(&settings_path(&data_dir), &settings)
}
