// Update service (PT-5): scheduling and state machine around the Tauri
// updater plugin. The plugin does the heavy lifting (manifest check,
// minisign verification, download, install); this module owns *when* a
// check runs, *what state* the UI shows, and the platform-specific relaunch.
// Since PT-54 the check also runs per release channel: the pre-release
// channel discovers the newest published release (RC or final) via the
// GitHub releases API and checks that release's own update manifest through
// the `update_check_channel` command — the plugin's install path is
// unchanged.
//
// The pure parts (phase list, interval math, due calculation, channel
// normalization, release picking) are exported and unit-tested; the service
// takes every side effect as an injectable function, so tests never touch
// the webview or the network. The UI (Updates tab, General banner,
// settings-icon badge — Phase 4) subscribes to state changes and renders
// from `state`. Per plan decision D5 the signal is indicator-only — nothing
// here ever shows a popup or overlay on its own, and per D8 nothing
// downloads before `install()` is called.

import { invoke } from "@tauri-apps/api/core";
import { Update } from "@tauri-apps/plugin-updater";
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

/**
 * Classifies a raw updater error message into a kind the UI can word around.
 * The plugin surfaces flat strings (no error codes) — and it lumps every
 * non-success endpoint response (404, 5xx, empty body) into its single
 * "Could not fetch a valid release JSON" message, so 4xx-vs-5xx is not
 * distinguishable from here without patching the plugin. Matching is
 * best-effort by message content; unknown wording returns "unknown" and the
 * UI shows its generic headline — the raw error always stays visible in the
 * details toggle.
 */
export function classifyUpdateError(message) {
  const m = String(message ?? "");
  if (!m) return "unknown";
  // The plugin's missing-feed signal (404 / non-success status / empty body).
  if (/Could not fetch a valid release JSON/i.test(m)) return "noFeed";
  // PT-54: GitHub releases API rate limit during pre-release-channel
  // discovery (the message may carry the reset time).
  if (/rate limit/i.test(m)) return "rateLimit";
  // Signature verification (install path) — tamper or corruption.
  if (/minisign|signature/i.test(m)) return "signature";
  // Network-level failures: DNS, refused, timeout, TLS, proxy, offline.
  if (/error sending request|connection|dns|timed?\s?out|network|proxy|tls|certificate|offline/i.test(m)) return "network";
  // The endpoint answered, but the body was not a valid manifest.
  if (/expected value|invalid type|missing field|deserialize|EOF while parsing|trailing characters/i.test(m)) return "malformed";
  // The manifest exists but has no entry for this installation.
  if (/was not found in the response|fallback platforms/i.test(m)) return "noTarget";
  // Misconfiguration (a dev-build edge).
  if (/does not have any endpoints/i.test(m)) return "config";
  return "unknown";
}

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

// --- Release channels (PT-54) -------------------------------------------------

/** The settings value of the pre-release channel (src/settings.js
 *  `UPDATE_CHANNELS`). Anything else normalizes to stable — the same
 *  fallback the settings merge applies to invalid persisted values. */
export const PRE_RELEASE_CHANNEL = "preRelease";

/** Normalizes a raw settings value to a known channel (unknown → stable). */
export function normalizeUpdateChannel(value) {
  return value === PRE_RELEASE_CHANNEL ? PRE_RELEASE_CHANNEL : "stable";
}

/** The GitHub releases API the pre-release channel discovers its feed from
 *  (unauthenticated; one request per pre-channel check — negligible at the
 *  updater's check cadence). */
const RELEASES_API_URL = "https://api.github.com/repos/ursweiss/PicTrain/releases?per_page=30";

/**
 * Picks the tag of the newest published release that carries an update
 * manifest (`latest.json`) — the pre-release channel's feed (PT-54). Pure:
 * given the releases API response array. Rules (plan PT-54): drop drafts
 * and releases without a manifest asset (D6 — an RC published without its
 * manifest would 404; the previous release with one is strictly more
 * useful); sort by publish date (creation date as fallback); newest wins.
 * Finals count like anything else — when the newest release is final, that
 * is what the pre-release channel offers ("pre contains finals" by
 * construction).
 */
export function pickLatestReleaseTag(releases) {
  if (!Array.isArray(releases)) return null;
  const usable = releases
    .filter(
      (r) =>
        r &&
        typeof r.tag_name === "string" &&
        r.tag_name !== "" &&
        r.draft !== true &&
        Array.isArray(r.assets) &&
        r.assets.some((a) => a && a.name === "latest.json"),
    )
    .sort((a, b) => {
      const at = Date.parse(a.published_at ?? a.created_at ?? "") || 0;
      const bt = Date.parse(b.published_at ?? b.created_at ?? "") || 0;
      return bt - at;
    });
  return usable.length > 0 ? usable[0].tag_name : null;
}

/** The default discovery: fetch the releases API and pick the tag. Throws
 *  with messages `classifyUpdateError` understands (rate limit / network). */
async function defaultLatestTag() {
  let response;
  try {
    response = await fetch(RELEASES_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
    });
  } catch (err) {
    throw new Error(`update check: could not reach the GitHub releases API (${errorMessage(err)})`);
  }
  if (!response.ok) {
    if (response.status === 403 || response.status === 429) {
      const reset = Number(response.headers.get("x-ratelimit-reset"));
      const when =
        Number.isFinite(reset) && reset > 0
          ? ` — it resets at ${new Date(reset * 1000).toLocaleTimeString()}`
          : "";
      throw new Error(`GitHub API rate limit reached${when}`);
    }
    throw new Error(`GitHub releases API responded with HTTP ${response.status}`);
  }
  const releases = await response.json().catch(() => null);
  const tag = pickLatestReleaseTag(releases);
  if (!tag) {
    throw new Error("no published release with an update manifest was found");
  }
  return tag;
}

/** The default check: the PT-54 channel command, wrapped in the plugin's
 *  exported `Update` class so `install()` stays on the plugin path (download
 *  + minisign verification + platform installer, unchanged). The command
 *  validates the channel/tag and returns the plugin's own metadata shape. */
async function defaultCheckImpl({ channel, tag }) {
  const metadata = await invoke("update_check_channel", { channel, tag: tag ?? null });
  return metadata ? new Update(metadata) : null;
}

/**
 * Creates the update service.
 *
 * Options (all injectable for tests):
 * - `getSettings`: `() => settings` — the interval, the release channel, the
 *   last-check timestamp and the macOS acknowledgment flag (the caller keeps
 *   settings in memory).
 * - `onStateChanged`: `(state) => void` — UI hook, called on every change.
 * - `onLastCheckPersist`: `(epochMs) => void` — called after a *successful*
 *   check; the caller persists it into the settings model. Failed checks do
 *   not persist, so the next tick/startup retries without hammering a dead
 *   endpoint.
 * - `checkImpl`: `({ channel, tag }) => Update|null` (default: the
 *   `update_check_channel` command, PT-54, wrapped in the plugin's `Update`
 *   class). `tag` is null unless the channel is the pre-release one.
 * - `latestTagImpl`: `() => tag` (default: the GitHub releases API
 *   discovery, PT-54) — only called for the pre-release channel.
 * - `relaunchImpl`: the plugin-process `relaunch()` (default).
 * - `installationInfoImpl`: `() => { kind, supportsInPlaceUpdate,
 *   requiresAdminPrompt }` (default: the backend command).
 *
 * Returns `{ start, maybeCheck, checkNow, install, channelChanged, state }`.
 */
export function createUpdateService({
  getSettings,
  onStateChanged,
  onLastCheckPersist,
  checkImpl = defaultCheckImpl,
  latestTagImpl = defaultLatestTag,
  relaunchImpl = relaunch,
  installationInfoImpl = defaultInstallationInfo,
} = {}) {
  const state = {
    phase: UPDATE_PHASES.Idle,
    /** Installation kind from the backend ("appimage", "deb", …). */
    kind: null,
    supportsInPlaceUpdate: false,
    requiresAdminPrompt: false,
    /** Epoch ms of the last successful check — seeded from the settings at
     *  start, then updated on every successful check. The Updates pane shows
     *  it; it is persisted into the settings via `onLastCheckPersist`. */
    lastCheckAt: null,
    /** Plain update data when available: { version, notes, date }. */
    update: null,
    /** { downloadedBytes, totalBytes } while downloading. */
    progress: null,
    /** Error message when the phase is "failed". */
    error: null,
    /** Which operation failed: "check" or "install" (null otherwise) — the
     *  UI words the failure accordingly. */
    failedAction: null,
    /** The classified failure kind (see `classifyUpdateError`): "noFeed",
     *  "rateLimit", "network", "signature", "malformed", "noTarget",
     *  "config" or "unknown" — the UI picks the friendly headline per kind;
     *  the raw message stays available in `error` (details toggle). */
    errorKind: null,
    /** The release channel the last check ran on (PT-54: "stable" or
     *  "preRelease") — the UI labels an offered update from it. */
    channel: "stable",
  };
  // The plugin's Update object (carries downloadAndInstall) — kept out of
  // `state` so the state stays plain serializable data for the UI.
  let currentUpdate = null;
  let started = false;
  // PT-54: bumped by every checkNow — a check that completes after a newer
  // one started (e.g. a channel switch) discards its result instead of
  // overwriting the newer state.
  let checkGeneration = 0;

  /** Releases the offered update's backend resource (best effort — a failed
   *  close only leaks the resource-table entry until the webview goes away). */
  function closeCurrentUpdate() {
    const previous = currentUpdate;
    currentUpdate = null;
    if (previous && typeof previous.close === "function") {
      Promise.resolve(previous.close()).catch(() => {});
    }
  }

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
      const message = errorMessage(err);
      setState({ phase: UPDATE_PHASES.Failed, error: message, errorKind: classifyUpdateError(message), failedAction: "check" });
      return;
    }
    const supported = Boolean(info?.supportsInPlaceUpdate);
    const seededLastCheck = Number(settings().lastUpdateCheckAt);
    setState({
      kind: info?.kind ?? null,
      supportsInPlaceUpdate: supported,
      requiresAdminPrompt: Boolean(info?.requiresAdminPrompt),
      lastCheckAt: Number.isFinite(seededLastCheck) && seededLastCheck > 0 ? seededLastCheck : null,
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
   * Runs a check on the given channel — the shared body of `checkNow` and
   * `channelChanged` (PT-54). Persists the timestamp only on success.
   */
  async function runCheck(channel) {
    const busy = [
      UPDATE_PHASES.Checking,
      UPDATE_PHASES.Downloading,
      UPDATE_PHASES.Installed,
    ];
    if (busy.includes(state.phase)) return;
    const generation = ++checkGeneration;
    setState({ phase: UPDATE_PHASES.Checking, error: null, channel });
    try {
      // PT-54: the pre-release channel discovers its feed first — the tag of
      // the newest published release (RC or final) that carries a manifest.
      let tag = null;
      if (channel === PRE_RELEASE_CHANNEL) {
        tag = await latestTagImpl();
      }
      const update = await checkImpl({ channel, tag });
      // A newer check superseded this one while it ran (e.g. the user
      // switched channels) — the newer result wins, this one is discarded.
      if (generation !== checkGeneration) return;
      closeCurrentUpdate();
      currentUpdate = update ?? null;
      const checkedAt = Date.now();
      if (update) {
        setState({
          phase: UPDATE_PHASES.Available,
          update: {
            version: update.version,
            notes: update.body ?? "",
            date: update.date ?? null,
          },
          lastCheckAt: checkedAt,
          failedAction: null,
          errorKind: null,
          error: null,
        });
      } else {
        setState({ phase: UPDATE_PHASES.UpToDate, update: null, lastCheckAt: checkedAt, failedAction: null, errorKind: null, error: null });
      }
      if (onLastCheckPersist) onLastCheckPersist(checkedAt);
    } catch (err) {
      if (generation !== checkGeneration) return;
      closeCurrentUpdate();
      const message = errorMessage(err);
      setState({
        phase: UPDATE_PHASES.Failed,
        error: message,
        errorKind: classifyUpdateError(message),
        failedAction: "check",
      });
    }
  }

  /**
   * Checks for updates now — the manual "Check for updates" button, or a due
   * scheduled check. Runs on the configured release channel (PT-54): the
   * pre-release channel discovers its feed (the newest published release's
   * tag) before checking. Persists the timestamp only on success.
   */
  async function checkNow() {
    await runCheck(normalizeUpdateChannel(settings().updateChannel));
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
      const message = errorMessage(err);
      setState({
        phase: UPDATE_PHASES.Failed,
        progress: null,
        error: message,
        errorKind: classifyUpdateError(message),
        failedAction: "install",
      });
    }
  }

  /**
   * PT-54 D2: the release channel selection changed in the Updates tab.
   * Re-checks immediately on the new channel — the offered update belongs to
   * the previous channel and is discarded. The channel comes from the caller:
   * the setting is not persisted at this point (the modal's edit is local
   * until Apply/OK saves it), so reading the settings would check the OLD
   * channel. A check already in flight is discarded by the generation guard.
   * Unsupported installations never check and stay put.
   */
  async function channelChanged(channel) {
    if (!state.supportsInPlaceUpdate) return;
    closeCurrentUpdate();
    setState({
      phase: UPDATE_PHASES.Idle,
      update: null,
      progress: null,
      error: null,
      errorKind: null,
      failedAction: null,
    });
    await runCheck(normalizeUpdateChannel(channel));
  }

  return { start, maybeCheck, checkNow, install, channelChanged, state };
}
