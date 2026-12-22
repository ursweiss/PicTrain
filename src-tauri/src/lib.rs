//! PicTrain application library.
//!
//! Contains the app entry point and the Tauri command surface. The frontend
//! talks to this through the image/settings commands below; all of the
//! logic lives in pure, unit-tested modules (`image_list`, `settings`,
//! `window_state`). The main window is created hidden, restored and shown in
//! setup — see `create_main_window` / `restore_main_window`.

mod commands;
pub(crate) mod image_list;
pub(crate) mod settings;
// The backend slideshow module is the pure-logic reference for the interval /
// order / repeat rules (it is pinned by Rust unit tests). The frontend
// (src/slideshow.js) owns the timer, the DOM and the actual playback, so the
// module is intentionally not wired into any Tauri command yet — suppress
// the dead-code warnings only for non-test builds where it is unused.
pub(crate) mod cache_policy;
// Canonical AppImage filename (PT-55): the app renames its own AppImage to
// `PicTrain-<arch>.AppImage` at startup and relaunches from the new path, so
// the versioned name from the initial download can never go stale across
// in-app updates. Linux-only, like desktop_integration.
#[cfg(target_os = "linux")]
mod appimage_naming;
#[cfg(target_os = "linux")]
mod desktop_integration;
// Linux single-instance hand-off (PT-51, re-scoped by PT-52): a second launch
// forwards its startup paths to the running instance over a runtime-dir unix
// socket and exits — proper single-instance semantics plus the
// "open a folder/file in a new window" UX, independent of any GTK/app-id
// mechanism (the app-id flag PT-51 tried was inert on GTK3 and is gone).
#[cfg(target_os = "linux")]
mod single_instance;
// HEIC support (PT-23): decoder init/helpers + the full-size transcode cache.
pub(crate) mod full_images;
pub(crate) mod heic;
#[cfg(test)]
mod large_profile;
// OS family detection for modifier-key naming and defaults (PT-38): pure
// compile-time mapping behind the get_platform command.
pub(crate) mod platform;
// Sleep/lock/screensaver inhibition while the slideshow plays (PT-33): pure
// hold/release state machine + cfg-gated platform implementations
// (D-Bus on Linux, SetThreadExecutionState on Windows, IOKit assertions on
// macOS). Driven by the set_slideshow_inhibit command.
mod power;
#[cfg_attr(not(test), allow(dead_code))]
pub(crate) mod slideshow;
// OS region-format locale tag for date/time formatting (PT-40): POSIX locale
// env vars (LC_TIME first — the category the desktop region format controls)
// on Unix, the user's "Standards and Formats" locale on Windows, and `None`
// on macOS (WebKit's default already follows AppleLocale). Normalized to a
// BCP-47-ish tag for the frontend's Intl calls.
pub(crate) mod system_locale;
pub(crate) mod thumb_worker;
pub(crate) mod thumbnails;
// Installation-type detection for in-app updates (PT-5): pure classification
// of what the running PicTrain is, so the frontend can gate the update UI.
pub(crate) mod update_support;
// WebKitGTK rendering workaround (Linux only, PT-49): disables the 2.54
// damaged-region compositing — on a transparent window it could skip the
// full-frame paint, leaving the app as an invisible, click-swallowing window
// after launch (julyx10/lap#554, rayburst#650/#705).
#[cfg(target_os = "linux")]
mod webkit;
pub(crate) mod window_state;

#[cfg(test)]
use image_list::ImageItem;
use tauri::image::Image;
use tauri::Manager;

/// Extracts file-or-folder paths from CLI arguments.
///
/// Arguments that look like flags (start with `-`) are ignored; everything
/// else is treated as a path passed to the app. The executable path itself
/// is already skipped by the caller.
pub fn parse_startup_paths(args: impl Iterator<Item = String>) -> Vec<String> {
    args.filter(|a| !a.starts_with('-')).collect()
}

/// Merges launch paths (CLI arguments) with paths the OS reported through
/// `RunEvent::Opened` (macOS Finder "Open With" delivers files as events,
/// not argv — and the event may land before the frontend has loaded).
/// Keeps the argument order first and drops duplicates.
pub fn merge_startup_paths(argv: Vec<String>, opened: &[String]) -> Vec<String> {
    let mut paths = argv;
    for path in opened {
        if !paths.contains(path) {
            paths.push(path.clone());
        }
    }
    paths
}

/// Wires the main window's native GTK enter/leave-notify-event signals
/// (Linux only).
///
/// The signals fire when the pointer enters or leaves the window entirely —
/// the one moment the DOM cannot reliably detect. The backend emits
/// `pointer-left-window` / `pointer-entered-window` events so the frontend can
/// hide (and later re-show) the chrome instantly and without flicker.
///
/// Note: this is intentionally best-effort. If the GTK signals cannot be
/// connected, the frontend simply falls back to its DOM-level leave/blur
/// handling.
#[cfg(target_os = "linux")]
fn wire_pointer_leave(window: &tauri::WebviewWindow) {
    use gtk::prelude::*;
    use tauri::Emitter;

    let Ok(gtk_window) = window.gtk_window() else {
        return;
    };

    // Per-window events: an app-wide `emit` would broadcast the pointer
    // movement to every open window (PT-51 multi-window).
    let leave_label = window.label().to_string();
    let app_handle = window.app_handle().clone();
    gtk_window.connect_leave_notify_event(move |_, _| {
        let _ = app_handle.emit_to(&leave_label, "pointer-left-window", ());
        gtk::glib::Propagation::Proceed
    });

    let enter_label = window.label().to_string();
    let app_handle = window.app_handle().clone();
    gtk_window.connect_enter_notify_event(move |_, _| {
        let _ = app_handle.emit_to(&enter_label, "pointer-entered-window", ());
        gtk::glib::Propagation::Proceed
    });
}

/// The label for an additional window: `main-2`, `main-3`, … skipping every
/// label already taken. The main window keeps the plain `main` label.
pub fn next_webview_label(existing: &[String]) -> String {
    let mut n = 2;
    loop {
        let candidate = format!("main-{n}");
        if !existing.contains(&candidate) {
            return candidate;
        }
        n += 1;
    }
}

/// Opens an extra window for a single-instance hand-off (PT-51): a second
/// launch handed its startup paths to this process over the unix socket; the
/// new window opens them through the frontend's existing `file-opened` path.
///
/// Runs on the main thread (the socket listener hops here via
/// `run_on_main_thread`). Best effort throughout — a failed window is logged,
/// never fatal.
#[cfg(target_os = "linux")]
fn spawn_handoff_window(app: &tauri::AppHandle, paths: Vec<String>) {
    use tauri::{Emitter, Listener};

    let mut config = match app.config().app.windows.first().cloned() {
        Some(config) => config,
        None => return,
    };
    let existing: Vec<String> = app.webview_windows().keys().cloned().collect();
    // Multi-window pattern from the tauri docs: clone the window config and
    // give the clone its own label (labels must be unique).
    config.label = next_webview_label(&existing);
    let builder = match tauri::WebviewWindowBuilder::from_config(app, &config) {
        Ok(builder) => builder,
        Err(e) => {
            eprintln!("single instance: cannot build hand-off window: {e}");
            return;
        }
    };
    let window = match builder.visible(false).build() {
        Ok(window) => window,
        Err(e) => {
            eprintln!("single instance: cannot create hand-off window: {e}");
            return;
        }
    };
    set_app_icon(&window);
    webkit::configure_webview(&window);
    wire_pointer_leave(&window);
    if let Err(e) = window.show() {
        eprintln!("single instance: cannot show hand-off window: {e}");
    }
    if paths.is_empty() {
        return;
    }
    // The frontend announces `window-ready` once its listeners are wired —
    // only then can this emit not be missed. (Main-window cold opens go
    // through the startup-argv path instead and never reach this.)
    let target = window.clone();
    let _ = window.listen("window-ready", move |_| {
        let _ = target.emit("file-opened", &paths);
    });
}

/// Binds the single-instance listener and wires incoming hand-offs to new
/// windows (PT-51). Linux only; called from setup after the main window
/// exists. A bind failure degrades to "no hand-off" (today's multi-process
/// behavior) and is logged.
#[cfg(target_os = "linux")]
fn wire_single_instance(app: &tauri::App) {
    let Some(path) = single_instance::handoff_socket_path() else {
        return;
    };
    let listener = match single_instance::bind_listener(&path) {
        Ok(listener) => listener,
        Err(e) => {
            eprintln!(
                "single instance: cannot bind {} — running without hand-off: {e}",
                path.display()
            );
            return;
        }
    };
    let handle = app.handle().clone();
    single_instance::serve(listener, move |paths| {
        let runner = handle.clone();
        let spawn_handle = handle.clone();
        let _ = runner.run_on_main_thread(move || spawn_handoff_window(&spawn_handle, paths));
    });
}

/// Restores the main window's size/position/fullscreen from the saved state.
///
/// Best effort — a restore failure must never block startup. The restore is
/// skipped when the `restoreWindowSizePosition` setting is disabled or no
/// usable state exists; the window is then shown at the configured default.
///
/// Note: on Wayland the window manager (not the client) places the window,
/// so the position is a no-op there — the size restore still works.
fn restore_main_window(window: &tauri::WebviewWindow) {
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    let state =
        crate::window_state::load_window_state(&crate::window_state::window_state_path(&data_dir));
    let Some(plan) =
        crate::window_state::restore_plan(settings.restore_window_size_position, state)
    else {
        return;
    };
    match plan {
        crate::window_state::WindowRestore::Fullscreen => {
            let _ = window.set_fullscreen(true);
        }
        crate::window_state::WindowRestore::Normal {
            width,
            height,
            x,
            y,
        } => {
            let _ = window.set_size(tauri::PhysicalSize::new(width, height));
            let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
        }
    }
}

/// Creates the main window hidden, restores it, and only then shows it.
///
/// The window is created hidden so the user never sees it flash in the
/// default position and size before the restore is applied. The restore is
/// applied only when the window is going to be shown — a hidden window does
/// not need it (and must stay hidden, e.g. the E2E background mode).
///
/// When the window is created by Tauri (the `create` flag is on, e.g. the
/// E2E background mode), this does nothing — the window is left as configured.
fn create_main_window(app: &tauri::App) -> Result<(), String> {
    let Some(config) = app.config().app.windows.first().cloned() else {
        return Ok(());
    };
    if config.create {
        return Ok(());
    }
    let window = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)
        .map_err(|e| format!("cannot build main window: {e}"))?
        .visible(false)
        .build()
        .map_err(|e| format!("cannot create main window: {e}"))?;
    if config.visible {
        restore_main_window(&window);
        let _ = window.show();
    }
    Ok(())
}

/// Sets the window's icon (title bar / taskbar) to the bundled app icon.
///
/// Tauri only loads a default window icon on Windows (from the embedded app-icon
/// resource) — elsewhere windows get no explicit icon, so without this the title bar
/// shows the OS fallback instead of PicTrain. Best effort: a failure logs and never
/// blocks startup — a missing title-bar icon is not worth crashing.
fn set_app_icon(window: &tauri::WebviewWindow) {
    let icon = match Image::from_bytes(include_bytes!("../icons/icon.png")) {
        Ok(icon) => icon,
        Err(e) => {
            eprintln!("cannot load app icon: {e}");
            return;
        }
    };
    if let Err(e) = window.set_icon(icon) {
        eprintln!("cannot set app icon: {e}");
    }
}

/// Applies the cache policy at startup: sweeps the thumbnail cache folder (or
/// clears it entirely in neverCache mode). Runs before the window is created, so no
/// files are in use yet — this is where the age/size boundaries are enforced.
///
/// Skipped in E2E mode (`TAURI_WEBDRIVER_PORT` set): the embedded-WebDriver
/// test build must never touch the real user cache. Best effort — a failure
/// logs and never blocks startup.
fn apply_cache_policy_on_startup() {
    // E2E test mode — never touch the real cache.
    if std::env::var_os("TAURI_WEBDRIVER_PORT").is_some() {
        return;
    }
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    let Some(cache_dir) = dirs::cache_dir() else {
        return;
    };
    let thumbs = crate::thumbnails::thumbnails_dir(&cache_dir);
    let _ = crate::cache_policy::apply_policy(
        &thumbs,
        &settings.cache_policy,
        &settings.cache_policy.thumbnails,
        &[],
    );
    // The full-size transcode cache (HEIC viewing copies, PT-23) sweeps under
    // its own folder policy.
    let full = crate::full_images::full_dir(&cache_dir);
    let _ = crate::cache_policy::apply_policy(
        &full,
        &settings.cache_policy,
        &settings.cache_policy.full,
        &[],
    );
    // Previews were removed (no backend preview pipeline anymore) — delete the
    // stale previews folder left behind by older versions. Best effort; it is
    // only ever PicTrain's own regenerable cache, so removing it is safe.
    let previews = cache_dir.join("pictrain").join("previews");
    let _ = std::fs::remove_dir_all(&previews);
}

/// Deletes everything in the thumbnail cache on exit (secure/onExit mode).
/// Called from the window close handler — nothing is in use at that point, so
/// no files are kept. Best effort: a failure logs and never blocks the close.
fn clear_cache_on_exit() {
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    if settings.cache_policy.mode != crate::settings::CachePolicyMode::OnExit {
        return;
    }
    let Some(cache_dir) = dirs::cache_dir() else {
        return;
    };
    let thumbs = crate::thumbnails::thumbnails_dir(&cache_dir);
    let _ = crate::cache_policy::clear_folder(&thumbs, &[]);
    let full = crate::full_images::full_dir(&cache_dir);
    let _ = crate::cache_policy::clear_folder(&full, &[]);
}

/// Saves the window size/position/fullscreen state on close.
///
/// Best effort — the close must never be blocked. The save is skipped when
/// the `restoreWindowSizePosition` setting is disabled.
fn save_window_state_on_close(window: &tauri::Window) {
    let Some(data_dir) = dirs::data_dir() else {
        return;
    };
    let settings = crate::settings::load_settings(&crate::settings::settings_path(&data_dir));
    if !settings.restore_window_size_position {
        return;
    }
    let (Ok(size), Ok(pos), Ok(fullscreen)) = (
        window.outer_size(),
        window.outer_position(),
        window.is_fullscreen(),
    ) else {
        return;
    };
    let state = crate::window_state::WindowState {
        width: size.width,
        height: size.height,
        x: pos.x,
        y: pos.y,
        fullscreen,
    };
    let _ = crate::window_state::save_window_state(
        &crate::window_state::window_state_path(&data_dir),
        &state,
    );
}

/// Releases the slideshow sleep inhibition on window close (PT-33). On macOS
/// the app can outlive the window, and the slideshow engine dies with the
/// webview — the hold must not survive the window. Best effort: the close
/// handler is synchronous, so it `try_lock`s — if an inhibit command is
/// mid-flight (a microsecond window), the release is skipped; the OS releases
/// the hold on process exit and any later release call clears it.
fn release_inhibit_on_close(window: &tauri::Window) {
    let holds = window.app_handle().state::<
        tokio::sync::Mutex<std::collections::HashMap<String, Option<crate::power::Handle>>>,
    >();
    let locked = holds.try_lock();
    if let Ok(mut holds) = locked {
        // Dropping the handle releases the OS resource. Per window label:
        // closing one window must not release another window's hold
        // (PT-51 multi-window).
        holds.remove(window.label());
    }
}

/// Handles `RunEvent::Opened` — files opened with the app (macOS: Finder
/// "Open With"). The event also fires at cold start, before the frontend
/// exists, so the paths are recorded in the managed pending list —
/// `get_startup_paths` merges them into the startup open — and emitted to
/// the frontend for warm opens. Best effort: a missing window or failed emit
/// is covered by the pending list.
#[cfg(target_os = "macos")]
fn handle_opened_urls(app: &tauri::AppHandle, urls: Vec<tauri::Url>) {
    use tauri::Emitter;

    let files: Vec<String> = urls
        .iter()
        .filter_map(|url| url.to_file_path().ok())
        .filter_map(|path| path.to_str().map(str::to_string))
        .collect();
    if files.is_empty() {
        return;
    }
    let state = app.state::<std::sync::Mutex<Vec<String>>>();
    let mut pending = state.lock().unwrap_or_else(|e| e.into_inner());
    pending.extend(files.iter().cloned());
    drop(pending);
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.emit("file-opened", &files);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Canonical AppImage name (PT-55): an AppImage whose file is not named
    // `PicTrain-<arch>.AppImage` is renamed and relaunched from the new path
    // — this process is disposable and exits. Before everything else, the
    // single-instance hand-off included: the disposable process must not
    // participate in any of it. Best effort — every failure path continues
    // normal startup (module docs).
    #[cfg(target_os = "linux")]
    if appimage_naming::relaunch_under_canonical_name_if_needed() {
        return;
    }

    // Linux single instance (PT-51, re-scoped by PT-52): when another instance
    // is already running, hand this launch's startup paths to it and exit —
    // before GTK/Tauri init, so the second process never becomes a second full
    // app instance. No-op elsewhere and in E2E test builds.
    #[cfg(target_os = "linux")]
    if single_instance::forward_if_another_instance_is_running() {
        return;
    }

    // HEIC decoding (PT-23): register the heifer hooks with the `image` crate
    // before anything can decode — idempotent, called once here.
    heic::init();

    let builder = tauri::Builder::default();

    // Embedded WebDriver server for GUI E2E testing (debug builds only —
    // never in production). See tests/e2e/ and AGENTS.md. Shadowing the
    // `builder` binding keeps this conditional registration warning-free in
    // non-wdio builds.
    #[cfg(feature = "wdio")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .plugin(tauri_plugin_dialog::init())
        // External links (About tab — PT-22). The capability scopes the
        // plugin to the GitHub / Ko-fi hosts; anything else is denied.
        .plugin(tauri_plugin_opener::init())
        // In-app updates (PT-5): check/download/install + relaunch. The
        // endpoint and the minisign public key live in tauri.conf.json
        // (plugins.updater); every bundle is signature-verified — that
        // cannot be disabled. The frontend gates the update UI on
        // `update_installation_info` (dev/E2E/package-managed never check).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        // Paths opened via OS file-open events (macOS `RunEvent::Opened`)
        // until the frontend reads them — see `get_startup_paths`.
        .manage(std::sync::Mutex::new(Vec::<String>::new()))
        // Slideshow sleep inhibition holds (PT-33), one slot per window label
        // (PT-51 multi-window): None when not held. tokio mutex: the command
        // holds its guard across the async acquire.
        .manage(tokio::sync::Mutex::new(std::collections::HashMap::<
            String,
            Option<crate::power::Handle>,
        >::new()))
        .setup(|app| {
            // Apply the cache policy (age/size sweeps, or a full clear in
            // neverCache mode) before the window exists — nothing is in use yet.
            apply_cache_policy_on_startup();
            // Linux: keep the user-level desktop entry in sync when running
            // as an AppImage, so PicTrain is selectable for image files
            // ("Open with"). Registration only — it never sets a default
            // application (see the module docs).
            #[cfg(target_os = "linux")]
            desktop_integration::register_if_appimage();
            // Grant asset-protocol access to the thumbnail cache directory so
            // the frontend can render generated thumbnails, and to the
            // full-size transcode cache (HEIC viewing copies, PT-23). Best
            // effort — ensure_thumbnail / ensure_transcoded_image re-grant it
            // on first use as well.
            if let Some(cache_dir) = dirs::cache_dir() {
                let thumbs_dir = crate::thumbnails::thumbnails_dir(&cache_dir);
                let _ = app.asset_protocol_scope().allow_directory(thumbs_dir, true);
                let full_dir = crate::full_images::full_dir(&cache_dir);
                let _ = app.asset_protocol_scope().allow_directory(full_dir, true);
            }
            // Create the main window hidden and restore it before it is
            // shown — the user never sees it flash in the default position
            // and size. The restore is best effort; a failure never blocks
            // startup. When the window is created by Tauri (the `create`
            // flag is on, e.g. the E2E background mode), this is a no-op.
            if let Err(e) = create_main_window(app) {
                eprintln!("window restore failed: {e}");
            }
            // Set the app icon on the main window (see `set_app_icon`). This
            // runs after the window exists, so it covers both creation paths:
            // the hidden window from `create_main_window` and the one Tauri
            // creates directly (the `create` flag, e.g. the E2E background mode).
            if let Some(window) = app.get_webview_window("main") {
                set_app_icon(&window);
                // PT-49: disable WebKitGTK's damaged-region compositing before
                // the page paints — see the module docs. Best effort: the
                // dispatch is queued on the event loop and logs its own
                // outcome to <data_dir>/pictrain/webkit.log.
                #[cfg(target_os = "linux")]
                webkit::configure_webview(&window);
                // Linux: connect to the main window's native leave-notify-event
                // signal. The webview does not reliably fire pointer-leave events
                // when the pointer moves outside the window, so the frontend
                // listens for this signal instead — it hides the chrome instantly
                // when the pointer leaves the window. The frontend falls back to
                // DOM-level events on platforms without the native signal.
                #[cfg(target_os = "linux")]
                wire_pointer_leave(&window);
            }
            // Linux: single-instance hand-off listener (PT-51) — a second
            // launch forwards its startup paths here and exits; this instance
            // opens the window for them.
            #[cfg(target_os = "linux")]
            wire_single_instance(app);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::images::open_images,
            commands::images::scan_folder,
            commands::images::expand_single_image,
            commands::images::get_startup_paths,
            commands::cache::get_cache_info,
            commands::cache::clear_cache,
            commands::cache::cleanup_cache,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::thumbnails::ensure_thumbnail,
            commands::full_images::ensure_transcoded_image,
            commands::power::set_slideshow_inhibit,
            commands::update::update_installation_info,
            commands::update::update_check_channel,
            commands::locale::system_locale,
            commands::platform::get_platform,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                // The saved window state belongs to the main window; extra
                // hand-off windows (PT-51) must not overwrite it.
                if window.label() == "main" {
                    save_window_state_on_close(window);
                }
                // PT-51 multi-window: while any window lives the cache is in
                // use — only the last close clears it (onExit mode).
                if window.app_handle().webview_windows().len() <= 1 {
                    clear_cache_on_exit();
                }
                release_inhibit_on_close(window);
            }
        })
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                handle_opened_urls(app, urls);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_startup_paths_keeps_paths() {
        let args = vec![
            "/home/user/photos".to_string(),
            "/home/user/pic.jpg".to_string(),
        ];
        let paths = parse_startup_paths(args.into_iter());
        assert_eq!(paths, vec!["/home/user/photos", "/home/user/pic.jpg"]);
    }

    #[test]
    fn parse_startup_paths_ignores_flags() {
        let args = vec![
            "--help".to_string(),
            "/home/user/pic.jpg".to_string(),
            "-v".to_string(),
        ];
        let paths = parse_startup_paths(args.into_iter());
        assert_eq!(paths, vec!["/home/user/pic.jpg"]);
    }

    #[test]
    fn parse_startup_paths_handles_empty_input() {
        let paths = parse_startup_paths(Vec::<String>::new().into_iter());
        assert!(paths.is_empty());
    }

    #[test]
    fn merge_startup_paths_appends_opened_paths_and_dedupes() {
        let argv = vec!["/photos/a.jpg".to_string()];
        let opened = vec!["/photos/a.jpg".to_string(), "/photos/b.jpg".to_string()];
        assert_eq!(
            merge_startup_paths(argv, &opened),
            vec!["/photos/a.jpg", "/photos/b.jpg"]
        );
    }

    #[test]
    fn merge_startup_paths_handles_empty_inputs() {
        assert_eq!(merge_startup_paths(vec![], &[]), Vec::<String>::new());
        let opened = vec!["/x.jpg".to_string()];
        assert_eq!(merge_startup_paths(vec![], &opened), vec!["/x.jpg"]);
    }

    #[test]
    fn image_item_serializes_camel_case() {
        let item = ImageItem {
            path: "/tmp/photo.jpg".to_string(),
            name: "photo.jpg".to_string(),
        };
        let json = serde_json::to_value(&item).expect("should serialize");
        assert_eq!(json["path"], "/tmp/photo.jpg");
        assert_eq!(json["name"], "photo.jpg");
    }
}
