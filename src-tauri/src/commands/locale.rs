//! Thin wrapper for the system-locale command (PT-40). The environment read
//! and the POSIX → BCP-47 parsing live in `crate::system_locale`; this file
//! only owns the Tauri surface.

/// Returns the OS region-format locale tag for date/time formatting ("de-CH"):
/// the POSIX locale environment on Unix, the user's "Standards and Formats"
/// locale on Windows. `None` on macOS — WebKit's default `Intl` locale already
/// follows the system region there — and whenever the platform source is
/// unavailable; the frontend then keeps the webview default instead. Best
/// effort: the read can never fail in a way the frontend has to special-case.
#[tauri::command]
pub fn system_locale() -> Result<Option<String>, String> {
    Ok(crate::system_locale::preferred_locale())
}
