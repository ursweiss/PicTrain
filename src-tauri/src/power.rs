//! Sleep/lock/screensaver inhibition while the slideshow plays (PT-33).
//!
//! The frontend drives this through the `set_slideshow_inhibit(active)`
//! command — acquire when the engine starts/resumes playing, release when it
//! pauses, stops, ends or the list changes. The hold itself is
//! platform-specific:
//!
//! - **Linux** — two independent D-Bus inhibitors, each acquired
//!   best-effort:
//!   - `org.freedesktop.ScreenSaver.Inhibit` (session bus) blocks the
//!     screensaver/auto-lock. The cookie is released by `UnInhibit` **or by
//!     the bus connection closing** (Idle Inhibition spec) — the handle owns
//!     the connection, so dropping it releases.
//!   - `org.freedesktop.login1.Manager.Inhibit("sleep:idle", …, "block")`
//!     (system bus) blocks suspend/hibernate. The reply is an inhibitor file
//!     descriptor: closing it releases the lock, and the kernel closes it if
//!     the process dies — no cleanup race.
//! - **Windows** — `SetThreadExecutionState(ES_CONTINUOUS |
//!   ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)`. The state is per-thread and
//!   set/clear must share the thread, so a dedicated thread holds it; thread
//!   death removes the request automatically (documented behavior).
//! - **macOS** — two IOKit power assertions
//!   (`PreventUserIdleDisplaySleep` + `PreventUserIdleSystemSleep`);
//!   `powerd` refcounts them per process and releases them on process exit.
//!
//! All three release automatically on process exit — the explicit release on
//! stop/close is hygiene, not the only line of defence.
//!
//! Known and accepted gaps (all documented platform behavior):
//! - User-initiated sleep (lid close, power button) is never prevented —
//!   every platform's API respects that intent by design.
//! - Windows: a *configured* screensaver may still execute over the slideshow
//!   ("this function does not stop the screen saver from executing" — MS);
//!   the display itself stays on.
//! - Linux: the ScreenSaver service may be absent on minimal setups — the
//!   login1 part still applies (logged, partial success is a success).

// ---------------------------------------------------------------------------
// Pure hold/release state machine — unit-tested without any platform API.
// ---------------------------------------------------------------------------

/// Whether an acquire request needs a new platform hold.
///
/// An acquire while a hold is live is an idempotent no-op — the frontend may
/// call the command at every slideshow transition without tracking state, and
/// racing invokes collapse into at most one hold.
pub fn acquire_needed<T>(slot: &Option<T>) -> bool {
    slot.is_none()
}

/// Clears the slot — dropping the handle releases the OS resource. Returns
/// whether a hold was actually released.
pub fn release<T>(slot: &mut Option<T>) -> bool {
    slot.take().is_some()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    /// Test handle that records its own drop — proves the release path
    /// actually drops the resource instead of just clearing the slot.
    struct DropFlag(Arc<AtomicBool>);

    impl Drop for DropFlag {
        fn drop(&mut self) {
            self.0.store(true, Ordering::SeqCst);
        }
    }

    #[test]
    fn acquire_needed_when_the_slot_is_empty() {
        let slot: Option<DropFlag> = None;
        assert!(acquire_needed(&slot));
    }

    #[test]
    fn acquire_is_not_needed_while_a_hold_is_live() {
        let slot = Some(DropFlag(Arc::new(AtomicBool::new(false))));
        assert!(!acquire_needed(&slot));
    }

    #[test]
    fn release_clears_the_slot_and_drops_the_handle() {
        let flag = Arc::new(AtomicBool::new(false));
        let mut slot = Some(DropFlag(flag.clone()));
        assert!(release(&mut slot));
        assert!(slot.is_none());
        assert!(
            flag.load(Ordering::SeqCst),
            "handle must be dropped on release"
        );
    }

    #[test]
    fn release_without_a_hold_is_a_noop() {
        let mut slot: Option<DropFlag> = None;
        assert!(!release(&mut slot));
        assert!(slot.is_none());
    }
}

// ---------------------------------------------------------------------------
// Platform implementations (inline modules — one file, one concern).
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
pub use linux::Handle;
#[cfg(target_os = "macos")]
pub use macos::Handle;
#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
pub use unsupported::Handle;
#[cfg(target_os = "windows")]
pub use windows::Handle;

/// Acquires the platform hold.
///
/// `async` so the Linux D-Bus path can await; the Windows/macOS paths
/// complete synchronously inside. Failures of the independent Linux
/// mechanisms are aggregated: partial success is a success (the failure is
/// logged), only a total failure returns `Err`.
pub async fn acquire() -> Result<Handle, String> {
    #[cfg(target_os = "linux")]
    {
        linux::acquire().await
    }
    #[cfg(target_os = "macos")]
    {
        macos::acquire()
    }
    #[cfg(target_os = "windows")]
    {
        windows::acquire()
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        unsupported::acquire()
    }
}

/// The app name passed to the OS inhibitors (shown in inhibitor listings /
/// power-settings UIs). Only the D-Bus (Linux) and IOKit (macOS) paths take
/// a name/reason — the Win32 execution state is anonymous.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub const APP_NAME: &str = "PicTrain";

/// The human-readable reason passed to the OS inhibitors.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub const REASON: &str = "Slideshow playing";

// ---------------------------------------------------------------------------
// Linux — org.freedesktop.ScreenSaver + org.freedesktop.login1 over D-Bus.
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod linux {
    use zbus::zvariant::OwnedFd;

    use super::{APP_NAME, REASON};

    /// The live hold: the session-bus connection keeps the ScreenSaver cookie
    /// alive (the spec releases it when the connection disconnects), the
    /// owned fd keeps the logind sleep/idle lock alive (closing it releases).
    ///
    /// The fields are write-only on purpose — this struct exists to own the
    /// OS resources until drop (RAII); nothing reads them back. (Release goes
    /// through the connections'/fd's own Drop, not through an explicit
    /// `UnInhibit` — a synchronous `Drop` cannot await the async D-Bus call,
    /// and the spec makes connection-close a full release.)
    #[allow(dead_code)]
    pub struct Handle {
        screensaver: Option<zbus::Connection>,
        cookie: u32,
        sleep: Option<OwnedFd>,
    }

    /// Acquires both inhibitors best-effort. Each mechanism is independent:
    /// one working is enough (the failure of the other is logged), only two
    /// failures are an error.
    pub async fn acquire() -> Result<Handle, String> {
        let screensaver = acquire_screensaver().await;
        let sleep = acquire_sleep().await;
        match (screensaver, sleep) {
            (Ok((conn, cookie)), Ok(fd)) => Ok(Handle {
                screensaver: Some(conn),
                cookie,
                sleep: Some(fd),
            }),
            (Ok((conn, cookie)), Err(e)) => {
                eprintln!("login1 sleep inhibitor unavailable: {e}");
                Ok(Handle {
                    screensaver: Some(conn),
                    cookie,
                    sleep: None,
                })
            }
            (Err(e), Ok(fd)) => {
                eprintln!("ScreenSaver idle inhibitor unavailable: {e}");
                Ok(Handle {
                    screensaver: None,
                    cookie: 0,
                    sleep: Some(fd),
                })
            }
            (Err(e1), Err(e2)) => Err(format!(
                "no sleep inhibitor available (screensaver: {e1}; login1: {e2})"
            )),
        }
    }

    /// `org.freedesktop.ScreenSaver.Inhibit(app, reason) -> cookie` on the
    /// session bus. Tries the spec object path first, then the legacy
    /// `/ScreenSaver` path older KDE (and a few other DEs) still expose.
    async fn acquire_screensaver() -> Result<(zbus::Connection, u32), String> {
        let conn = zbus::Connection::session()
            .await
            .map_err(|e| format!("session bus: {e}"))?;
        let mut last_err = String::from("no object path answered");
        for path in ["/org/freedesktop/ScreenSaver", "/ScreenSaver"] {
            match conn
                .call_method(
                    Some("org.freedesktop.ScreenSaver"),
                    path,
                    Some("org.freedesktop.ScreenSaver"),
                    "Inhibit",
                    &(APP_NAME, REASON),
                )
                .await
            {
                Ok(reply) => {
                    let cookie: u32 = reply
                        .body()
                        .deserialize()
                        .map_err(|e| format!("Inhibit reply: {e}"))?;
                    return Ok((conn, cookie));
                }
                Err(e) => last_err = format!("{path}: {e}"),
            }
        }
        Err(last_err)
    }

    /// `org.freedesktop.login1.Manager.Inhibit("sleep:idle", who, why,
    /// "block") -> fd` on the system bus. The fd is dup'd into this process
    /// by the kernel — it stays valid after the connection is gone, and
    /// closing it (Handle drop) releases the lock.
    async fn acquire_sleep() -> Result<OwnedFd, String> {
        let conn = zbus::Connection::system()
            .await
            .map_err(|e| format!("system bus: {e}"))?;
        let reply = conn
            .call_method(
                Some("org.freedesktop.login1"),
                "/org/freedesktop/login1",
                Some("org.freedesktop.login1.Manager"),
                "Inhibit",
                &("sleep:idle", APP_NAME, REASON, "block"),
            )
            .await
            .map_err(|e| format!("login1 Inhibit: {e}"))?;
        let fd: OwnedFd = reply
            .body()
            .deserialize()
            .map_err(|e| format!("login1 fd reply: {e}"))?;
        Ok(fd)
    }
}

// ---------------------------------------------------------------------------
// Windows — SetThreadExecutionState on a dedicated thread.
// ---------------------------------------------------------------------------

#[cfg(target_os = "windows")]
mod windows {
    use std::sync::mpsc::{self, Sender};

    use windows_sys::Win32::System::Power::{
        SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED,
    };

    /// The live hold: dropping the sender closes the channel, which tells the
    /// power thread to clear the execution state and exit. If the thread dies
    /// first, the OS removes the request automatically (documented behavior),
    /// so no cleanup path can leak.
    ///
    /// The field is write-only on purpose — it exists for its Drop side
    /// effect (channel close → thread clears the execution state).
    #[allow(dead_code)]
    pub struct Handle {
        release: Sender<()>,
    }

    /// Spawns the power thread, which sets the execution state on this same
    /// thread (the state is per-thread; set and clear must share it) and
    /// blocks until the handle is dropped. The ack channel carries the Win32
    /// result back to the caller.
    pub fn acquire() -> Result<Handle, String> {
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let (ack_tx, ack_rx) = mpsc::channel::<Result<(), String>>();
        std::thread::Builder::new()
            .name("pictrain-power".to_string())
            .spawn(move || {
                let prev = unsafe {
                    SetThreadExecutionState(
                        ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED,
                    )
                };
                if prev == 0 {
                    let _ = ack_tx.send(Err("SetThreadExecutionState failed".to_string()));
                    return;
                }
                let _ = ack_tx.send(Ok(()));
                // Hold until the handle is dropped (channel closed), then
                // clear: ES_CONTINUOUS alone resets all request flags.
                let _ = release_rx.recv();
                unsafe {
                    SetThreadExecutionState(ES_CONTINUOUS);
                }
            })
            .map_err(|e| format!("power thread: {e}"))?;
        let ack = ack_rx
            .recv()
            .map_err(|_| "power thread died before ack".to_string())?;
        ack?;
        Ok(Handle {
            release: release_tx,
        })
    }
}

// ---------------------------------------------------------------------------
// macOS — IOKit power assertions.
// ---------------------------------------------------------------------------

#[cfg(target_os = "macos")]
mod macos {
    use core_foundation::base::TCFType;
    use core_foundation::string::{CFString, CFStringRef};

    use super::{APP_NAME, REASON};

    /// `kIOPMAssertionLevelOn`.
    const K_IOPM_ASSERTION_LEVEL_ON: u32 = 255;
    /// `kIOReturnSuccess`.
    const K_IO_RETURN_SUCCESS: i32 = 0;
    /// `kIOPMAssertPreventUserIdleDisplaySleep` — keeps the display on.
    const DISPLAY_ASSERTION: &str = "PreventUserIdleDisplaySleep";
    /// `kIOPMAssertPreventUserIdleSystemSleep` — keeps the system from
    /// idle-sleeping. (`PreventSystemSleep` is deprecated since 10.9 and
    /// fights lid-close — a user action — so it is deliberately not used.)
    const SYSTEM_ASSERTION: &str = "PreventUserIdleSystemSleep";

    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOPMAssertionCreateWithName(
            assertion_type: CFStringRef,
            assertion_level: u32,
            assertion_name: CFStringRef,
            assertion_id: *mut u32,
        ) -> i32;
        fn IOPMAssertionRelease(assertion_id: u32) -> i32;
    }

    /// The live hold: the assertion ids, released on drop. `powerd` also
    /// releases them automatically if the process exits.
    pub struct Handle {
        ids: Vec<u32>,
    }

    impl Drop for Handle {
        fn drop(&mut self) {
            for id in &self.ids {
                // Best effort — the process-exit release covers any failure.
                unsafe {
                    IOPMAssertionRelease(*id);
                }
            }
        }
    }

    /// Creates both assertions; on failure releases what was already taken
    /// and returns the error (the command path logs it, the slideshow
    /// continues unaffected).
    pub fn acquire() -> Result<Handle, String> {
        let name = CFString::new(&format!("{APP_NAME}: {REASON}"));
        let mut ids: Vec<u32> = Vec::new();
        for kind in [DISPLAY_ASSERTION, SYSTEM_ASSERTION] {
            let ty = CFString::new(kind);
            let mut id: u32 = 0;
            let ret = unsafe {
                IOPMAssertionCreateWithName(
                    ty.as_concrete_TypeRef(),
                    K_IOPM_ASSERTION_LEVEL_ON,
                    name.as_concrete_TypeRef(),
                    &mut id,
                )
            };
            if ret != K_IO_RETURN_SUCCESS {
                for taken in &ids {
                    unsafe {
                        IOPMAssertionRelease(*taken);
                    }
                }
                return Err(format!("IOPMAssertionCreateWithName({kind}) -> {ret}"));
            }
            ids.push(id);
        }
        Ok(Handle { ids })
    }
}

// ---------------------------------------------------------------------------
// Unsupported platforms — the app only ships Linux/macOS/Windows; the stub
// keeps the module sound everywhere else.
// ---------------------------------------------------------------------------

#[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
mod unsupported {
    pub struct Handle;

    pub async fn acquire() -> Result<Handle, String> {
        Err("sleep inhibition is not supported on this platform".to_string())
    }
}
