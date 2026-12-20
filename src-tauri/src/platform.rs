//! OS family detection (PT-38): the frontend needs to know which OS it runs
//! on to present the correct modifier-key names and defaults (Cmd on macOS,
//! Ctrl elsewhere). Pure compile-time mapping — `std::env::consts::OS` is a
//! constant of the compilation target — so there is no I/O and no platform
//! API involved, and the module is unit-testable on every host.

/// The OS family this binary is built for: `"macos"`, `"linux"` or
/// `"windows"`. Any other target is reported as `"linux"` — the family whose
/// modifier semantics the frontend uses as its baseline.
pub fn platform_kind() -> &'static str {
    match std::env::consts::OS {
        "macos" => "macos",
        "windows" => "windows",
        _ => "linux",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn platform_kind_returns_a_known_tag() {
        assert!(matches!(platform_kind(), "macos" | "linux" | "windows"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn platform_kind_is_macos_on_macos() {
        assert_eq!(platform_kind(), "macos");
    }

    #[cfg(not(target_os = "macos"))]
    #[test]
    fn platform_kind_is_not_macos_off_macos() {
        assert_ne!(platform_kind(), "macos");
    }
}
