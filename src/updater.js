// Update service (PT-5): scheduling and state machine around the Tauri
// updater plugin. The plugin does the heavy lifting (manifest check,
// minisign verification, download, install); this module owns *when* a
// check runs, *what state* the UI shows, and the platform-specific relaunch.
//
// The pure parts (phase list, interval math, due calculation) are exported
// and unit-tested; the service takes every side effect as an injectable
// function, so tests never touch the webview or the network. The UI (Updates
// tab, General banner, settings-icon badge — Phase 4) subscribes to state
// changes and renders from `state`. Per plan decision D5 the signal is
// indicator-only — nothing here ever shows a popup or overlay on its own,
// and per D8 nothing downloads before `install()` is called.

import { invoke } from "@tauri-apps/api/core";
import { check } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Update lifecycle phases the UI renders from. */
export const UPDATE_PHASES = Object.freeze({
  /** The installation does not support in-place updates (package-managed, dev build). */
  Unsupported: "unsupported",
  /** Supported installation, no check run yet (or the next one is not due). */
  Idle: "idle",
  /** A check is in flight. */
  Checking: "checking",
  /** An update is available — `state.update` carries version/notes/date. */
  Available: "available",
  /** The installed version is the latest known. */
  UpToDate: "upToDate",
  /** Check or install failed — `state.error` carries the message. */
  Failed: "failed",
  /** Download in progress — `state.progress` carries byte counts. */
  Downloading: "downloading",
  /** Installed — awaiting the relaunch (or the installer's own restart). */
  Installed: "installed",
});

/** Milliseconds between automatic checks for an interval value; `null` = never ("off" and anything unknown). */
export function intervalMs(interval) {
  if (interval === "daily") return DAY_MS;
  if (interval === "weekly") return 7 * DAY_MS;
  return null;
}

/**
 * True when a scheduled check is due: "off" never is; a never-successful
 * check (missing/invalid timestamp) always is; otherwise once the interval
 * has elapsed. `now` is injectable for tests.
 */
export function checkDue({ interval, lastCheckAt, now = Date.now() } = {}) {
  const ms = intervalMs(interval);
  if (ms === null) return false;
  if (!Number.isFinite(lastCheckAt) || lastCheckAt <= 0) return true;
  return now - lastCheckAt >= ms;
}

/** Default installation-info source: the backend detection command (PT-5). */
async function defaultInstallationInfo() {
  return invoke("update_installation_info");
}

function errorMessage(err) {
  return String(err?.message ?? err);
}

/**
 * Creates the update service.
 *
 * Options (all injectable for tests):
 * - `getSettings`: `() => settings` — the interval, the last-check timestamp
 *   and the macOS acknowledgment flag (the caller keeps settings in memory).
 * - `onStateChanged`: `(state) => void` — UI hook, called on every change.
 * - `onLastCheckPersist`: `(epochMs) => void` — called after a *successful*
 *   check; the caller persists it into the settings model. Failed checks do
 *   not persist, so the next tick/startup retries without hammering a dead
 *   endpoint.
 * - `checkImpl`: the plugin's `check()` (default).
 * - `relaunchImpl`: the plugin-process `relaunch()` (default).
 * - `installationInfoImpl`: `() => { kind, supportsInPlaceUpdate,
 *   requiresAdminPrompt }` (default: the backend command).
 *
 * Returns `{ start, maybeCheck, checkNow, install, state }`.
 */
export function createUpdateService({
  getSettings,
  onStateChanged,
  onLastCheckPersist,
  checkImpl = check,
  relaunchImpl = relaunch,
  installationInfoImpl = defaultInstallationInfo,
} = {}) {
  const state = {
    phase: UPDATE_PHASES.Idle,
    /** Installation kind from the backend ("appimage", "deb", …). */
    kind: null,
    supportsInPlaceUpdate: false,
    requiresAdminPrompt: false,
    /** Plain update data when available: { version, notes, date }. */
    update: null,
    /** { downloadedBytes, totalBytes } while downloading. */
    progress: null,
    /** Error message when the phase is "failed". */
    error: null,
  };
  // The plugin's Update object (carries downloadAndInstall) — kept out of
  // `state` so the state stays plain serializable data for the UI.
  let currentUpdate = null;
  let started = false;

  function settings() {
    return (getSettings ? getSettings() : null) || {};
  }

  function setState(patch) {
    Object.assign(state, patch);
    if (onStateChanged) onStateChanged(state);
  }

  /**
   * Loads the installation info and runs the first scheduled check when due.
   * Idempotent. Unsupported installations (package-managed, dev builds) stop
   * here — no check ever runs for them (no network, no badge).
   */
  async function start() {
    if (started) return;
    started = true;
    let info;
    try {
      info = await installationInfoImpl();
    } catch (err) {
      setState({ phase: UPDATE_PHASES.Failed, error: errorMessage(err) });
      return;
    }
    const supported = Boolean(info?.supportsInPlaceUpdate);
    setState({
      kind: info?.kind ?? null,
      supportsInPlaceUpdate: supported,
      requiresAdminPrompt: Boolean(info?.requiresAdminPrompt),
      phase: supported ? UPDATE_PHASES.Idle : UPDATE_PHASES.Unsupported,
    });
    if (supported) await maybeCheck();
  }

  /** Runs a check only when the configured interval says it is due. Safe to call from a periodic timer. */
  async function maybeCheck() {
    // Only from quiet phases — never interrupt an in-flight check, download
    // or install, and never re-check while an update is already on offer.
    const quiet = [
      UPDATE_PHASES.Idle,
      UPDATE_PHASES.UpToDate,
      UPDATE_PHASES.Failed,
    ];
    if (!quiet.includes(state.phase)) return;
    if (checkDue({ interval: settings().updateCheckInterval, lastCheckAt: settings().lastUpdateCheckAt })) {
      await checkNow();
    }
  }

  /**
   * Checks for updates now — the manual "Check for updates" button, or a due
   * scheduled check. Persists the timestamp only on success.
   */
  async function checkNow() {
    const busy = [
      UPDATE_PHASES.Checking,
      UPDATE_PHASES.Downloading,
      UPDATE_PHASES.Installed,
    ];
    if (busy.includes(state.phase)) return;
    setState({ phase: UPDATE_PHASES.Checking, error: null });
    try {
      const update = await checkImpl();
      currentUpdate = update ?? null;
      if (update) {
        setState({
          phase: UPDATE_PHASES.Available,
          update: {
            version: update.version,
            notes: update.body ?? "",
            date: update.date ?? null,
          },
          error: null,
        });
      } else {
        setState({ phase: UPDATE_PHASES.UpToDate, update: null, error: null });
      }
      if (onLastCheckPersist) onLastCheckPersist(Date.now());
    } catch (err) {
      currentUpdate = null;
      setState({ phase: UPDATE_PHASES.Failed, error: errorMessage(err) });
    }
  }

  /**
   * Downloads and installs the available update (D8: only this call ever
   * downloads). The macOS acknowledgment gate (D2) is enforced here — the UI
   * also disables the button, but a UI bug must not bypass the warning.
   * Windows needs no relaunch call: the installer restarts the app itself
   * (and the plugin exits the process when it launches the installer).
   */
  async function install() {
    if (state.phase !== UPDATE_PHASES.Available || !currentUpdate) return;
    if (state.kind === "macosUnsigned" && !settings().macosUpdatesAcknowledged) {
      setState({
        phase: UPDATE_PHASES.Failed,
        error: "macOS updates require acknowledging the security warning first (Updates tab).",
      });
      return;
    }
    setState({
      phase: UPDATE_PHASES.Downloading,
      progress: { downloadedBytes: 0, totalBytes: 0 },
      error: null,
    });
    try {
      await currentUpdate.downloadAndInstall((event) => {
        if (event.event === "Started" || event.event === "Progress") {
          const chunk = Number(event.data?.chunkLength) || 0;
          const total = Number(event.data?.contentLength) || 0;
          setState({
            progress: {
              downloadedBytes: (state.progress?.downloadedBytes ?? 0) + chunk,
              totalBytes: total || state.progress?.totalBytes || 0,
            },
          });
        }
        // "Finished" — the plugin completes the install after the callback.
      });
      setState({ phase: UPDATE_PHASES.Installed, progress: null });
      if (state.kind !== "windows") {
        await relaunchImpl();
      }
    } catch (err) {
      setState({ phase: UPDATE_PHASES.Failed, progress: null, error: errorMessage(err) });
    }
  }

  return { start, maybeCheck, checkNow, install, state };
}
