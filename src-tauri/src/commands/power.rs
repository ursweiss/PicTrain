//! Thin wrapper for the slideshow sleep/lock/screensaver inhibition (PT-33).
//! The state machine and the platform implementations live in
//! `crate::power`; this file only owns the Tauri surface.

use tauri::State;
use tokio::sync::Mutex;

/// Holds (or releases) the OS sleep/lock/screensaver inhibition while the
/// slideshow plays.
///
/// Idempotent: acquiring while a hold is live keeps the single hold, releasing
/// without a hold is a no-op — the frontend may call it at every slideshow
/// transition without tracking state. Managed state is a
/// `tokio::sync::Mutex<Option<Handle>>`; dropping the handle releases the OS
/// resource.
///
/// The mutex is the async-aware tokio one on purpose: its guard is `Send`
/// (Tauri commands must be), so it can be held across the platform acquire,
/// and concurrent invokes serialize — the later request always wins.
///
/// Best effort: a failure is returned as `Err` and the frontend logs it —
/// the slideshow itself never blocks on it.
#[tauri::command]
pub async fn set_slideshow_inhibit(
    active: bool,
    state: State<'_, Mutex<Option<crate::power::Handle>>>,
) -> Result<(), String> {
    let mut slot = state.lock().await;
    if active {
        if crate::power::acquire_needed(&slot) {
            *slot = Some(crate::power::acquire().await?);
        }
    } else {
        crate::power::release(&mut slot);
    }
    Ok(())
}
