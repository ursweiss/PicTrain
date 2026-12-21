//! WebKitGTK rendering workaround (Linux only) — PT-49.
//!
//! WebKitGTK 2.54's compositor redraws only each frame's **damaged regions**.
//! In a transparent window (`transparent: true` + the transparent
//! `html, body` in `src/style.css`), every region that is not redrawn shows
//! the desktop through — and on some GPU/driver/compositor combinations the
//! initial full-frame paint is skipped entirely, intermittently: the window
//! opens mapped and focused but visually empty, swallowing every click
//! (julyx10/lap#554, AnInsomniacy/rayburst#650 and #705). Disabling the
//! `UseDamagingInformationForCompositing` feature makes every frame a full
//! repaint — the fix rayburst shipped (v4.1.2 `src-tauri/src/webkit.rs`).
//!
//! The feature is turned off through a runtime symbol lookup (`dlsym`)
//! instead of a link-time binding: the feature API is WebKitGTK 2.42+, and a
//! link-time reference would keep the app from starting on older WebKitGTK.
//! A WebKitGTK that does not know the feature (older than 2.42, or removed
//! upstream) simply keeps it — the no-op is logged, nothing breaks.
//!
//! Timing: [`configure_webview`] dispatches through the Tauri event loop
//! (`Webview::with_webview` is a message, not a synchronous call), so the
//! setting lands on the main thread shortly after `setup` — before the page
//! paints meaningful content, and in any case live for every frame after it.
//!
//! The outcome of each launch is appended to `<data_dir>/pictrain/webkit.log`
//! (best effort): stderr from a file-manager launch goes nowhere visible, so
//! the log is the only field evidence of which branch ran.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// The WebKit feature that limits compositing to a frame's damaged rectangles.
/// Disabling it forces every frame to repaint whole.
const DAMAGE_COMPOSITING_FEATURE: &str = "UseDamagingInformationForCompositing";

/// What the configuration found and did on this launch — reported through
/// the startup log (see [`log_startup_state`]).
#[derive(Debug, Clone, PartialEq, Eq)]
enum DamageCompositing {
    /// The feature was found and disabled — every frame repaints whole.
    Disabled,
    /// This WebKitGTK does not know the feature (older than 2.42, or removed
    /// upstream) — nothing to disable; rendering behaves as before.
    NotFound,
    /// The webview, its settings or the dispatch failed. Best effort only.
    Error(String),
}

impl DamageCompositing {
    /// The short state token written to the startup log.
    fn token(&self) -> String {
        match self {
            Self::Disabled => "disabled".to_string(),
            Self::NotFound => "not-found".to_string(),
            Self::Error(e) => format!("error: {e}"),
        }
    }
}

/// Disables damaged-region compositing on the main window's webview and logs
/// the outcome (Linux only — called from `setup`).
///
/// Best effort: the webview dispatch is asynchronous (Tauri queues it on the
/// event loop), so the outcome is logged from the dispatch itself, never
/// from this call. Nothing here can block or fail startup.
pub fn configure_webview(window: &tauri::WebviewWindow) {
    let dispatch = window.with_webview(|platform| {
        log_startup_state(&disable_damage_compositing(platform));
    });
    if let Err(e) = dispatch {
        log_startup_state(&DamageCompositing::Error(format!(
            "webview not configured: {e}"
        )));
    }
}

/// Reaches the webview's `WebKitSettings` and disables the damaged-region
/// compositing feature through the runtime symbol lookup in [`features`].
fn disable_damage_compositing(platform: tauri::webview::PlatformWebview) -> DamageCompositing {
    use webkit2gtk::{glib::object::ObjectType, WebViewExt};
    let Some(settings) = platform.inner().settings() else {
        return DamageCompositing::Error("webview has no settings".to_string());
    };
    // SAFETY: `settings` is alive for the call — it is owned by the webview,
    // and the dispatch runs this closure on the GTK main thread that owns
    // both. The pointer is only passed to WebKitGTK's own feature API.
    let found = unsafe {
        features::disable(
            settings.as_ptr().cast::<std::ffi::c_void>(),
            DAMAGE_COMPOSITING_FEATURE,
        )
    };
    if found {
        DamageCompositing::Disabled
    } else {
        DamageCompositing::NotFound
    }
}

/// WebKitGTK's feature API (2.42+), looked up at runtime: binding it at link
/// time would keep the app from starting on an older WebKitGTK.
mod features {
    use std::ffi::{c_char, c_int, c_void, CStr};

    // `dlsym` is declared locally instead of pulling in `libc`: glibc's
    // RTLD_DEFAULT is NULL, and dlsym(NULL, …) searches the global symbol
    // scope — which contains the already-loaded libwebkit2gtk-4.1.so.0.
    unsafe extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }
    const RTLD_DEFAULT: *mut c_void = std::ptr::null_mut();

    type AllFeatures = unsafe extern "C" fn() -> *mut c_void;
    type ListLength = unsafe extern "C" fn(*mut c_void) -> usize;
    type ListGet = unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void;
    type ListUnref = unsafe extern "C" fn(*mut c_void);
    type Identifier = unsafe extern "C" fn(*mut c_void) -> *const c_char;
    type SetEnabled = unsafe extern "C" fn(*mut c_void, *mut c_void, c_int);

    /// Resolves `name` in the global symbol scope; None when this WebKitGTK
    /// does not export it.
    fn symbol(name: &CStr) -> Option<usize> {
        // SAFETY: dlsym with the RTLD_DEFAULT handle resolves the named
        // symbol in the already-loaded libraries; it returns NULL when the
        // symbol is absent, which the caller treats as "not available".
        let address = unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) };
        (!address.is_null()).then_some(address as usize)
    }

    /// Turns `identifier` off in `settings`, when this WebKitGTK has both the
    /// feature API and the feature itself. Returns true when the feature was
    /// found and disabled.
    ///
    /// # Safety
    /// `settings` must point to a live `WebKitSettings`, on the GTK thread
    /// that owns it.
    pub unsafe fn disable(settings: *mut c_void, identifier: &str) -> bool {
        // SAFETY: each address is either None (handled below — the whole call
        // degrades to a no-op) or the dlsym-resolved address of the named
        // WebKitGTK function. The transmutes pair an address with the
        // signature the symbol actually has — WebKitGTK's public feature API,
        // stable since 2.42. usize is pointer-sized on every supported target.
        let (Some(all), Some(length), Some(get), Some(unref), Some(id), Some(set)) = (
            symbol(c"webkit_settings_get_all_features"),
            symbol(c"webkit_feature_list_get_length"),
            symbol(c"webkit_feature_list_get"),
            symbol(c"webkit_feature_list_unref"),
            symbol(c"webkit_feature_get_identifier"),
            symbol(c"webkit_settings_set_feature_enabled"),
        ) else {
            return false;
        };
        let all: AllFeatures = unsafe { std::mem::transmute(all) };
        let list_length: ListLength = unsafe { std::mem::transmute(length) };
        let list_get: ListGet = unsafe { std::mem::transmute(get) };
        let list_unref: ListUnref = unsafe { std::mem::transmute(unref) };
        let feature_get_identifier: Identifier = unsafe { std::mem::transmute(id) };
        let set_feature_enabled: SetEnabled = unsafe { std::mem::transmute(set) };

        // SAFETY: the list is owned by this call; the loop only reads it and
        // the final unref releases it exactly once.
        let list = unsafe { all() };
        if list.is_null() {
            return false;
        }
        let count = unsafe { list_length(list) };
        let mut found = false;
        for index in 0..count {
            // SAFETY: index < count; each item is a live WebKitFeature owned
            // by the list until the unref below.
            let feature = unsafe { list_get(list, index) };
            if feature.is_null() {
                continue;
            }
            // SAFETY: feature is live for the call; the identifier is a
            // NUL-terminated static string owned by WebKitGTK.
            let name = unsafe { feature_get_identifier(feature) };
            if !name.is_null() && CStr::from_ptr(name).to_bytes() == identifier.as_bytes() {
                // SAFETY: feature is live; settings is live (caller contract).
                unsafe { set_feature_enabled(settings, feature, 0) };
                found = true;
                break;
            }
        }
        // SAFETY: list came from all() and has not been released yet.
        unsafe { list_unref(list) };
        found
    }
}

// --- Startup log -----------------------------------------------------------

/// Cap on the log file size — past it, only the last [`LOG_MAX_LINES`] lines
/// are kept (the log is field evidence for a rare bug; recent launches are
/// what matter).
const LOG_MAX_BYTES: usize = 8192;
const LOG_MAX_LINES: usize = 60;

/// Appends one line describing this launch's outcome to
/// `<data_dir>/pictrain/webkit.log`. Best effort — the caller logs failures
/// via eprintln; the log must never block startup.
fn log_startup_state(state: &DamageCompositing) {
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let path = data_dir.join("pictrain").join("webkit.log");
    let line = format!(
        "{} damage-compositing={}\n",
        utc_timestamp(SystemTime::now()),
        state.token()
    );
    if let Err(e) = append_log_line(&path, &line) {
        eprintln!("cannot write webkit startup log: {e}");
    }
}

/// Rewrites `path` as `existing` (trimmed to the last [`LOG_MAX_LINES`] lines
/// when it grew past [`LOG_MAX_BYTES`]) followed by `line`. Read-rewrite is
/// deliberate: one small file, no append/partial-write edge cases.
fn append_log_line(path: &Path, line: &str) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let existing = std::fs::read_to_string(path).unwrap_or_default();
    let base = if existing.len() > LOG_MAX_BYTES {
        last_lines(&existing, LOG_MAX_LINES)
    } else {
        existing
    };
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)?;
    file.write_all(base.as_bytes())?;
    file.write_all(line.as_bytes())?;
    Ok(())
}

/// Keeps the last `max` lines of `text` (with a trailing newline unless the
/// result is empty).
fn last_lines(text: &str, max: usize) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let start = lines.len().saturating_sub(max);
    let mut out = lines[start..].join("\n");
    if !out.is_empty() {
        out.push('\n');
    }
    out
}

/// Formats `time` as an ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:MM:SSZ`).
/// No chrono in the tree — the civil-date conversion is the standard
/// days-from-civil algorithm (Howard Hinnant), unit-tested below.
fn utc_timestamp(time: SystemTime) -> String {
    let secs = match time.duration_since(UNIX_EPOCH) {
        Ok(d) => i64::try_from(d.as_secs()).unwrap_or(i64::MAX),
        Err(e) => {
            // A SystemTime before the epoch (representable on 64-bit
            // platforms): duration_since errors with the distance to the
            // epoch — negate it. Sub-second precision is irrelevant for a log
            // timestamp.
            -(i64::try_from(e.duration().as_secs()).unwrap_or(i64::MAX))
        }
    };
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

/// Converts days since the Unix epoch (1970-01-01) to a civil
/// `(year, month, day)` — handles negative days (pre-1970) and leap years.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32; // [1, 12]
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_formats_as_utc() {
        assert_eq!(
            utc_timestamp(SystemTime::UNIX_EPOCH),
            "1970-01-01T00:00:00Z"
        );
    }

    #[test]
    fn known_dates_format_correctly() {
        // 2000-01-01T00:00:00Z — the Y2K anchor.
        assert_eq!(
            utc_timestamp(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(946_684_800)),
            "2000-01-01T00:00:00Z"
        );
        // 2024-02-29T00:00:00Z — a leap day.
        assert_eq!(
            utc_timestamp(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_709_164_800)),
            "2024-02-29T00:00:00Z"
        );
        // 2026-12-21T14:56:02Z — the PT-49 investigation timestamp.
        assert_eq!(
            utc_timestamp(SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_797_864_962)),
            "2026-12-21T14:56:02Z"
        );
    }

    #[test]
    fn civil_from_days_handles_negative_days() {
        // 1969-12-31 and 1968-12-31 — the days before the epoch (1969 a
        // common year, 1968 a leap year). SystemTime itself cannot be built
        // portably before the epoch (its arithmetic is platform-dependent),
        // so the conversion — the part with real logic — is tested directly.
        assert_eq!(civil_from_days(-1), (1969, 12, 31));
        assert_eq!(civil_from_days(-366), (1968, 12, 31));
    }

    #[test]
    fn last_lines_keeps_everything_below_the_cap() {
        let text = "a\nb\nc\n";
        assert_eq!(last_lines(text, 60), "a\nb\nc\n");
    }

    #[test]
    fn last_lines_trims_to_the_last_n_lines() {
        let text = "a\nb\nc\nd\ne\n";
        assert_eq!(last_lines(text, 2), "d\ne\n");
    }

    #[test]
    fn last_lines_handles_empty_and_missing_newline() {
        assert_eq!(last_lines("", 60), "");
        assert_eq!(last_lines("a\nb", 60), "a\nb\n");
        assert_eq!(last_lines("a\nb", 5), "a\nb\n");
    }

    #[test]
    fn log_line_rewrites_with_the_new_line_appended() {
        let dir = std::env::temp_dir().join(format!(
            "pictrain-webkit-log-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        std::fs::create_dir_all(&dir).expect("temp dir should be created");
        let path = dir.join("webkit.log");
        std::fs::write(&path, "first\nsecond\n").expect("seed");

        append_log_line(&path, "third\n").expect("append");
        assert_eq!(
            std::fs::read_to_string(&path).expect("read"),
            "first\nsecond\nthird\n"
        );

        // Overflow: the file is rewritten with only the last N lines. The
        // seed must grow past LOG_MAX_BYTES to trigger the trim (1200 lines
        // of "line-NNNN\n" ≈ 11 KB).
        let mut big = String::new();
        for i in 0..1200 {
            big.push_str(&format!("line-{i:04}\n"));
        }
        std::fs::write(&path, &big).expect("seed big");
        append_log_line(&path, "fresh\n").expect("append big");
        let result = std::fs::read_to_string(&path).expect("read big");
        assert!(result.ends_with("line-1199\nfresh\n"), "got: {result}");
        assert_eq!(result.lines().count(), LOG_MAX_LINES + 1);

        std::fs::remove_dir_all(&dir).ok();
    }
}
