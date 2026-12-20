//! Platform Tauri commands: thin wrappers around the pure logic in `platform`.

use crate::platform::platform_kind;

/// Returns the OS family the app runs on: `"macos"`, `"linux"` or `"windows"`.
/// The frontend derives modifier-key naming and shortcut defaults from it
/// (PT-38).
#[tauri::command]
pub fn get_platform() -> Result<String, String> {
    Ok(platform_kind().to_string())
}
