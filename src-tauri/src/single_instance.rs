//! Linux single-instance hand-off.
//!
//! Why this exists: the hand-off was introduced together with `app.enableGTKAppId`,
//! which was meant to give Wayland compositors a stable app identity. That
//! flag turned out to be inert on the GTK3 stack — GTK3 never sends
//! `xdg_toplevel.set_app_id` (verified; see `docs/known-issues.md`) —
//! and was removed again. What the hand-off needed was the single-instance semantics
//! itself: without a mechanism, every launch after the first would be another
//! independent process (separate window, separate cache sweeps, duplicate
//! GApplication identities if the flag ever came back). This module provides
//! proper single-instance behavior — and keeps the "second launch opens a
//! window with those files" UX (`%F` hand-off) — *before* the second process
//! ever reaches Tauri:
//!
//! - the first instance binds a unix socket in `$XDG_RUNTIME_DIR` and keeps a
//!   listener thread;
//! - a second launch connects in `run()` (before the builder exists), sends
//!   its startup paths as one JSON message and exits;
//! - the primary opens a new window with those paths — see
//!   `wire_single_instance` / `spawn_handoff_window` in `lib.rs`.
//!
//! Degraded modes are safe by design: no `$XDG_RUNTIME_DIR`, a bind conflict
//! with a *live* primary, or the E2E test build (`TAURI_WEBDRIVER_PORT` set)
//! simply disables the hand-off — PicTrain then behaves like the pre-hand-off
//! app (independent processes per launch).
//!
//! The pure logic (socket path, message codec, stale-socket decision, the
//! hand-off decision) is unit-tested; the IO surface (connect/bind/serve)
//! stays thin, like the `commands/` layer and `desktop_integration`.

use std::io::{self, ErrorKind, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};

/// Socket file name inside the runtime dir. Debug builds get their own name,
/// so `tauri dev` never hands off into a running release AppImage (or vice
/// versa) — the two are separate apps as far as development is concerned.
const SOCKET_NAME: &str = "pictrain-single-instance.sock";
const SOCKET_NAME_DEBUG: &str = "pictrain-single-instance-debug.sock";

/// The socket path inside a runtime dir, or `None` when there is none.
pub fn socket_path(runtime_dir: Option<&Path>, debug: bool) -> Option<PathBuf> {
    let dir = runtime_dir?;
    let name = if debug {
        SOCKET_NAME_DEBUG
    } else {
        SOCKET_NAME
    };
    Some(dir.join(name))
}

/// Encodes a hand-off message: `{"paths": ["…", …]}`.
pub fn encode_message(paths: &[String]) -> String {
    let value = serde_json::json!({ "paths": paths });
    value.to_string()
}

/// Decodes a hand-off message; `None` when the bytes are not a
/// `{"paths": [strings]}` object (malformed or foreign traffic on the socket).
pub fn decode_message(bytes: &[u8]) -> Option<Vec<String>> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let paths = value.get("paths")?.as_array()?;
    paths
        .iter()
        .map(|path| path.as_str().map(str::to_string))
        .collect::<Option<Vec<String>>>()
}

/// True when a connect/bind error means "no primary is listening" — a missing
/// or stale socket file — rather than a live peer. Only these kinds let
/// [`bind_listener`] heal a stale socket file.
pub fn is_no_listener(err: &io::Error) -> bool {
    matches!(
        err.kind(),
        ErrorKind::NotFound | ErrorKind::ConnectionRefused | ErrorKind::ConnectionAborted
    )
}

/// Hands this process's startup paths to the primary. Returns `true` when a
/// primary took them — the caller must then exit without starting Tauri.
/// Drops the stream right after writing: the listener reads until EOF.
pub fn forward_to_primary(path: &Path, paths: &[String]) -> bool {
    let Ok(mut stream) = UnixStream::connect(path) else {
        return false;
    };
    stream
        .write_all(encode_message(paths).as_bytes())
        .and_then(|_| stream.flush())
        .is_ok()
}

/// Binds the listener socket, healing a stale socket file left by a dead
/// primary. An `AddrInUse` with a *live* peer is an error — the caller then
/// runs without the hand-off (degraded, safe).
pub fn bind_listener(path: &Path) -> io::Result<UnixListener> {
    match UnixListener::bind(path) {
        Ok(listener) => Ok(listener),
        Err(err) if err.kind() == ErrorKind::AddrInUse => match probe(path) {
            Err(probe_err) if is_no_listener(&probe_err) => {
                std::fs::remove_file(path)?;
                UnixListener::bind(path)
            }
            _ => Err(err),
        },
        Err(err) => Err(err),
    }
}

/// Probes the socket: `Ok` when a live primary answers, otherwise the connect
/// error (which [`is_no_listener`] classifies).
fn probe(path: &Path) -> io::Result<()> {
    UnixStream::connect(path).map(|_| ())
}

/// Serves the listener on a background thread: one JSON message per
/// connection, decoded and passed to `on_paths`. Malformed messages and
/// dropped connections are skipped — a bad hand-off must never kill the
/// listener or the app.
pub fn serve(listener: UnixListener, on_paths: impl Fn(Vec<String>) + Send + 'static) {
    std::thread::spawn(move || {
        for connection in listener.incoming() {
            let Ok(mut connection) = connection else {
                continue;
            };
            let mut buffer = String::new();
            if connection.read_to_string(&mut buffer).is_err() {
                continue;
            }
            if let Some(paths) = decode_message(buffer.as_bytes()) {
                on_paths(paths);
            }
        }
    });
}

/// The socket path when the hand-off is active at all: a runtime dir exists
/// and this is not an E2E test build. The WebDriver suites launch the app
/// several times (viewer + landing, foreground reruns) — they must neither
/// forward into each other nor become a hand-off target for real launches.
pub fn handoff_socket_path() -> Option<PathBuf> {
    if std::env::var_os("TAURI_WEBDRIVER_PORT").is_some() {
        return None;
    }
    socket_path(dirs::runtime_dir().as_deref(), cfg!(debug_assertions))
}

/// Runs the second-launch check from `run()`: hands the startup paths to a
/// running primary when there is one. Returns `true` when this process is a
/// secondary that just handed off and must exit.
pub fn forward_if_another_instance_is_running() -> bool {
    let Some(path) = handoff_socket_path() else {
        return false;
    };
    let paths = crate::parse_startup_paths(std::env::args().skip(1));
    forward_to_primary(&path, &paths)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A unique socket path per test, cleaned up afterwards.
    struct TempSocket(PathBuf);

    impl TempSocket {
        fn new(tag: &str) -> Self {
            let path = std::env::temp_dir().join(format!(
                "pictrain-si-test-{}-{}-{tag}.sock",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.subsec_nanos())
                    .unwrap_or(0)
            ));
            Self(path)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempSocket {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    #[test]
    fn socket_path_needs_a_runtime_dir() {
        assert_eq!(socket_path(None, false), None);
        assert_eq!(
            socket_path(Some(Path::new("/run/user/1000")), false),
            Some(PathBuf::from(
                "/run/user/1000/pictrain-single-instance.sock"
            ))
        );
    }

    #[test]
    fn debug_builds_get_their_own_socket() {
        let release = socket_path(Some(Path::new("/run/user/1000")), false).unwrap();
        let debug = socket_path(Some(Path::new("/run/user/1000")), true).unwrap();
        assert_ne!(release, debug);
        assert!(debug.ends_with("pictrain-single-instance-debug.sock"));
    }

    #[test]
    fn message_round_trips() {
        let paths = vec!["/photos/a.jpg".to_string(), "/photos".to_string()];
        assert_eq!(
            decode_message(encode_message(&paths).as_bytes()),
            Some(paths)
        );
    }

    #[test]
    fn decode_rejects_garbage_and_wrong_shapes() {
        assert_eq!(decode_message(b"not json"), None);
        assert_eq!(decode_message(b"[]"), None);
        assert_eq!(decode_message(br#"{"paths": "nope"}"#), None);
        assert_eq!(decode_message(br#"{"paths": [1, 2]}"#), None);
        assert_eq!(decode_message(br#"{"other": []}"#), None);
    }

    #[test]
    fn empty_path_list_round_trips() {
        assert_eq!(decode_message(encode_message(&[]).as_bytes()), Some(vec![]));
    }

    #[test]
    fn no_listener_covers_missing_and_stale_sockets_only() {
        assert!(is_no_listener(&io::Error::from(ErrorKind::NotFound)));
        assert!(is_no_listener(&io::Error::from(
            ErrorKind::ConnectionRefused
        )));
        assert!(!is_no_listener(&io::Error::from(
            ErrorKind::PermissionDenied
        )));
    }

    #[test]
    fn forward_fails_without_a_primary() {
        let socket = TempSocket::new("no-primary");
        assert!(!forward_to_primary(socket.path(), &["/x.jpg".to_string()]));
    }

    #[test]
    fn forward_delivers_the_paths_to_a_live_listener() {
        let socket = TempSocket::new("forward");
        let listener = UnixListener::bind(socket.path()).unwrap();
        let received = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let sink = received.clone();
        serve(listener, move |paths| {
            sink.lock().unwrap().extend(paths);
        });
        let paths = vec!["/photos/b.jpg".to_string()];
        assert!(forward_to_primary(socket.path(), &paths));
        // Give the listener thread a moment to read the connection.
        for _ in 0..100 {
            if !received.lock().unwrap().is_empty() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        assert_eq!(*received.lock().unwrap(), paths);
    }

    #[test]
    fn bind_heals_a_stale_socket_file() {
        let socket = TempSocket::new("stale");
        let listener = UnixListener::bind(socket.path()).unwrap();
        drop(listener); // dead primary: the socket file stays behind
        let healed = bind_listener(socket.path());
        assert!(healed.is_ok(), "stale socket should be healed: {healed:?}");
        drop(healed);
    }

    #[test]
    fn bind_refuses_to_steal_a_live_socket() {
        let socket = TempSocket::new("live");
        let _live = UnixListener::bind(socket.path()).unwrap();
        let result = bind_listener(socket.path());
        assert!(result.is_err());
        assert_eq!(result.unwrap_err().kind(), ErrorKind::AddrInUse);
    }
}
