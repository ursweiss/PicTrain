//! Window state Tauri commands: thin wrappers over the pure window-state
//! logic in `window_state`.

use crate::window_state::{window_state_path, WindowState};

/// Returns the saved window size/position, or `null` when no state exists.
#[tauri::command]
pub fn load_window_state() -> Result<Option<WindowState>, String> {
    let data_dir = dirs::data_dir().ok_or_else(|| "no app data directory found".to_string())?;
    Ok(crate::window_state::load_window_state(&window_state_path(
        &data_dir,
    )))
}

/// Persists the window size/position. Best effort on the caller side.
#[tauri::command]
pub fn save_window_state(state: WindowState) -> Result<(), String> {
    let data_dir = dirs::data_dir().ok_or_else(|| "no app data directory found".to_string())?;
    crate::window_state::save_window_state(&window_state_path(&data_dir), &state)
}
