//! The user's region-format locale tag (PT-40).
//!
//! Date/time display must follow the region format configured in the OS, not
//! the webview's default locale — which differs per platform and per engine:
//!
//! - **Linux (WebKitGTK)**: the default derives from `LANG` and ignores the
//!   desktop region format (`LC_TIME`), which is exactly the variable KDE/GNOME
//!   region settings control. The desktop session exports the POSIX locale
//!   variables, so the tag is read from the environment in precedence order.
//! - **Windows (WebView2/Chromium)**: the default `Intl` locale is the browser
//!   UI language, not the OS region format (chromium#685200 — intentional).
//!   The region format lives in the user's "Standards and Formats" locale,
//!   readable via `GetUserDefaultLocaleName` (the `LocaleName` value under
//!   `HKCU\Control Panel\International`).
//! - **macOS (WKWebView)**: WebKit's default `Intl` locale already follows the
//!   system region (`AppleLocale`), and GUI sessions set no `LANG` at all —
//!   overriding it would be a regression, so the command answers `None` and
//!   the webview default stands.
//!
//! The parsing is pure and unit-tested; the platform reads are thin wrappers
//! (same split as `power.rs`). A `None` answer always degrades to the
//! webview default, never to a wrong tag.

/// POSIX locale categories in precedence order: `LC_TIME` is the category the
/// region format controls; the rest are the conventional fallbacks.
const LOCALE_ENV_VARS: [&str; 4] = ["LC_TIME", "LC_ALL", "LC_MESSAGES", "LANG"];

/// Win32 `LOCALE_NAME_MAX_LENGTH` (winnls.h) — the buffer size
/// `GetUserDefaultLocaleName` expects. Not exported by windows-sys 0.61.
#[cfg(target_os = "windows")]
const LOCALE_NAME_MAX_LENGTH: usize = 85;

/// Normalizes a locale name ("de_CH.UTF-8", "de-CH", "C") to a BCP-47-ish tag
/// for `Intl` ("de-CH"). Codesets and modifiers carry no formatting and are
/// dropped; `_` becomes `-`. Returns `None` for the POSIX "C"/"POSIX" locales,
/// empty values and anything without a sane language[-script][-region] shape —
/// those must fall through to the next source instead of poisoning formatting.
pub fn parse_locale_tag(raw: &str) -> Option<String> {
    // "de_CH.UTF-8@euro" → "de_CH" (codeset + modifier carry no formatting).
    let base = raw.split(['.', '@']).next()?.trim();
    if base.is_empty() || base == "C" || base == "POSIX" {
        return None;
    }
    let normalized = base.replace('_', "-");
    let parts: Vec<&str> = normalized.split('-').collect();
    if parts.len() > 3 {
        return None;
    }
    let alphabetic = |p: &str| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphabetic());
    // language[-script][-region]: 2-3 letters, then an optional 4-letter
    // script and/or a 2-3-letter region.
    if !alphabetic(parts[0]) || !(2..=3).contains(&parts[0].len()) {
        return None;
    }
    if parts.len() >= 2 && (!alphabetic(parts[1]) || !(2..=4).contains(&parts[1].len())) {
        return None;
    }
    if parts.len() == 3 && (!alphabetic(parts[2]) || !(2..=3).contains(&parts[2].len())) {
        return None;
    }
    Some(parts.join("-"))
}

/// Returns the first parseable locale tag from the given environment
/// (injected for tests), in precedence order. Unused on platforms whose
/// source is not the environment (Windows/macOS) outside tests.
#[cfg_attr(any(target_os = "windows", target_os = "macos"), allow(dead_code))]
pub fn preferred_locale_with(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    LOCALE_ENV_VARS
        .iter()
        .filter_map(|name| get(name).as_deref().and_then(parse_locale_tag))
        .next()
}

/// The user's "Standards and Formats" locale — what Windows formats dates,
/// times and numbers with (region settings, independent of the UI language).
#[cfg(target_os = "windows")]
fn windows_locale() -> Option<String> {
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Globalization::GetUserDefaultLocaleName;

    let mut buf = [0u16; LOCALE_NAME_MAX_LENGTH];
    let len = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
    if len <= 0 || len as usize >= buf.len() {
        return None; // buffer too small or Win32 failure — degrade, never guess
    }
    let name = std::ffi::OsString::from_wide(&buf[..len as usize]);
    parse_locale_tag(&name.to_string_lossy())
}

/// The platform source of the OS region-format locale tag. macOS answers
/// `None`: WebKit's default `Intl` locale already follows AppleLocale (the
/// region setting), and GUI sessions export no `LANG` — any override (env or
/// `navigator.language`) would be language-only and wrong.
#[cfg(target_os = "macos")]
fn os_locale() -> Option<String> {
    None
}

#[cfg(target_os = "windows")]
fn os_locale() -> Option<String> {
    windows_locale()
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn os_locale() -> Option<String> {
    // The desktop session exports the POSIX locale variables; LC_TIME first.
    preferred_locale_with(|name| std::env::var(name).ok())
}

/// The OS region-format locale tag for date/time formatting, or `None` when
/// the platform has no independent source — the frontend then keeps the
/// webview default (which is region-correct on macOS).
pub fn preferred_locale() -> Option<String> {
    os_locale()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env_with(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let pairs: Vec<(String, String)> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |name: &str| {
            pairs
                .iter()
                .find(|(k, _)| k == name)
                .map(|(_, v)| v.clone())
        }
    }

    #[test]
    fn parses_posix_locale_names_to_bcp47_tags() {
        assert_eq!(parse_locale_tag("de_CH.UTF-8").as_deref(), Some("de-CH"));
        assert_eq!(parse_locale_tag("en-US").as_deref(), Some("en-US"));
        assert_eq!(parse_locale_tag("de").as_deref(), Some("de"));
        assert_eq!(
            parse_locale_tag("zh_Hans_CN").as_deref(),
            Some("zh-Hans-CN")
        );
        // Codesets and modifiers carry no formatting.
        assert_eq!(
            parse_locale_tag("en_US.UTF-8@euro").as_deref(),
            Some("en-US")
        );
        assert_eq!(parse_locale_tag("  de_CH  ").as_deref(), Some("de-CH"));
        // Windows LocaleName values are plain BCP-47 — same parser.
        assert_eq!(parse_locale_tag("de-CH").as_deref(), Some("de-CH"));
        assert_eq!(parse_locale_tag("en-GB").as_deref(), Some("en-GB"));
    }

    #[test]
    fn rejects_locales_with_no_formatting_information() {
        assert_eq!(parse_locale_tag("C"), None);
        assert_eq!(parse_locale_tag("POSIX"), None);
        assert_eq!(parse_locale_tag(""), None);
        // Non-alphabetic subtags are not locale tags.
        assert_eq!(parse_locale_tag("en_123"), None);
        assert_eq!(parse_locale_tag("1234"), None);
        // More than language[-script][-region].
        assert_eq!(parse_locale_tag("de-CH-too-far"), None);
    }

    #[test]
    fn prefers_lc_time_over_the_other_categories() {
        // The desktop region format lives in LC_TIME — it wins over LANG.
        let get = env_with(&[("LC_TIME", "de_CH.UTF-8"), ("LANG", "en_US.UTF-8")]);
        assert_eq!(preferred_locale_with(get).as_deref(), Some("de-CH"));
    }

    #[test]
    fn falls_through_unusable_values_to_the_next_category() {
        // LC_TIME = "C" carries no formatting — fall through to LC_ALL.
        let get = env_with(&[
            ("LC_TIME", "C"),
            ("LC_ALL", "de_DE.UTF-8"),
            ("LANG", "en_US.UTF-8"),
        ]);
        assert_eq!(preferred_locale_with(get).as_deref(), Some("de-DE"));
        // Unset LC_TIME/LC_ALL → LC_MESSAGES, then LANG.
        let get = env_with(&[("LC_MESSAGES", "fr_FR.UTF-8"), ("LANG", "en_US.UTF-8")]);
        assert_eq!(preferred_locale_with(get).as_deref(), Some("fr-FR"));
    }

    #[test]
    fn returns_none_when_no_category_is_usable() {
        assert_eq!(preferred_locale_with(env_with(&[])), None);
        assert_eq!(preferred_locale_with(env_with(&[("LANG", "C")])), None);
        assert_eq!(
            preferred_locale_with(env_with(&[("LC_TIME", "C"), ("LANG", "POSIX")])),
            None
        );
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_answers_a_locale_without_any_environment() {
        // Every Windows account has a user default locale — the FFI path
        // (GetUserDefaultLocaleName) must answer on a real Windows box.
        assert!(os_locale().is_some());
    }
}
