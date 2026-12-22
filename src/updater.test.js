import { describe, it, expect, vi } from "vitest";
import {
  UPDATE_PHASES,
  intervalMs,
  checkDue,
  createUpdateService,
  classifyUpdateError,
  normalizeUpdateChannel,
  pickLatestReleaseTag,
} from "./updater.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_734_652_800_000; // fixed "now" for the due-math tests

/** A fake plugin Update object with a simulated download. */
function fakeUpdate({ version = "1.2.0", fail = false } = {}) {
  return {
    version,
    body: "Release notes",
    date: "2026-12-20T00:00:00Z",
    downloadAndInstall: vi.fn(async (onEvent) => {
      if (fail) throw new Error("download exploded");
      onEvent({ event: "Started", data: { contentLength: 100, chunkLength: 0 } });
      onEvent({ event: "Progress", data: { contentLength: 100, chunkLength: 40 } });
      onEvent({ event: "Progress", data: { contentLength: 100, chunkLength: 60 } });
      onEvent({ event: "Finished", data: {} });
    }),
  };
}

function makeService({
  settings = {},
  info = { kind: "appimage", supportsInPlaceUpdate: true, requiresAdminPrompt: false },
  checkImpl,
  latestTagImpl,
  relaunchImpl,
  infoImpl,
} = {}) {
  const snapshots = [];
  const persist = vi.fn();
  const service = createUpdateService({
    getSettings: () => settings,
    onStateChanged: (s) => snapshots.push({ ...s }),
    onLastCheckPersist: persist,
    checkImpl: checkImpl ?? (async () => null),
    // Defaulted so a test that never expects discovery can never reach the
    // real fetch — an unexpected discovery fails loudly instead.
    latestTagImpl: latestTagImpl ?? vi.fn(async () => "v0.0.0-test"),
    relaunchImpl: relaunchImpl ?? vi.fn(async () => {}),
    installationInfoImpl: infoImpl ?? (async () => info),
  });
  return { service, snapshots, persist };
}

describe("intervalMs", () => {
  it("maps the known intervals and treats anything else as off", () => {
    expect(intervalMs("off")).toBe(null);
    expect(intervalMs("daily")).toBe(DAY);
    expect(intervalMs("weekly")).toBe(7 * DAY);
    expect(intervalMs("hourly")).toBe(null);
    expect(intervalMs(undefined)).toBe(null);
  });
});

describe("checkDue", () => {
  it("never checks when off", () => {
    expect(checkDue({ interval: "off", lastCheckAt: null, now: NOW })).toBe(false);
    expect(checkDue({ interval: "off", lastCheckAt: 0, now: NOW })).toBe(false);
  });

  it("checks immediately when no successful check exists", () => {
    for (const lastCheckAt of [null, undefined, 0, -5, "banana", NaN]) {
      expect(checkDue({ interval: "daily", lastCheckAt, now: NOW })).toBe(true);
    }
  });

  it("respects the elapsed interval", () => {
    expect(checkDue({ interval: "daily", lastCheckAt: NOW, now: NOW })).toBe(false);
    expect(checkDue({ interval: "daily", lastCheckAt: NOW - 25 * 60 * 60 * 1000, now: NOW })).toBe(true);
    expect(checkDue({ interval: "weekly", lastCheckAt: NOW - 2 * DAY, now: NOW })).toBe(false);
    expect(checkDue({ interval: "weekly", lastCheckAt: NOW - 8 * DAY, now: NOW })).toBe(true);
  });
});

describe("createUpdateService — start", () => {
  it("stops at unsupported installations without ever checking", async () => {
    const check = vi.fn(async () => null);
    const { service, snapshots } = makeService({
      settings: { updateCheckInterval: "weekly", lastUpdateCheckAt: null },
      info: { kind: "packageManaged", supportsInPlaceUpdate: false, requiresAdminPrompt: false },
      checkImpl: check,
    });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.Unsupported);
    expect(service.state.kind).toBe("packageManaged");
    expect(check).not.toHaveBeenCalled();
    expect(snapshots.at(-1).phase).toBe(UPDATE_PHASES.Unsupported);
  });

  it("runs the due check on a supported installation and persists the timestamp", async () => {
    const update = fakeUpdate();
    const check = vi.fn(async () => update);
    const { service, persist } = makeService({
      settings: { updateCheckInterval: "weekly", lastUpdateCheckAt: null },
      checkImpl: check,
    });
    await service.start();
    expect(check).toHaveBeenCalledTimes(1);
    expect(service.state.phase).toBe(UPDATE_PHASES.Available);
    expect(service.state.update).toEqual({ version: "1.2.0", notes: "Release notes", date: "2026-12-20T00:00:00Z" });
    expect(typeof service.state.lastCheckAt).toBe("number");
    expect(persist).toHaveBeenCalledTimes(1);
    expect(typeof persist.mock.calls[0][0]).toBe("number");
  });

  it("skips the check when it is not due yet", async () => {
    const check = vi.fn(async () => null);
    const { service } = makeService({
      settings: { updateCheckInterval: "daily", lastUpdateCheckAt: Date.now() },
      checkImpl: check,
    });
    await service.start();
    expect(check).not.toHaveBeenCalled();
    expect(service.state.phase).toBe(UPDATE_PHASES.Idle);
  });

  it("seeds lastCheckAt from the settings for display", async () => {
    const recent = Date.now(); // fresh → the scheduled check is not due
    const { service } = makeService({
      settings: { updateCheckInterval: "daily", lastUpdateCheckAt: recent },
    });
    await service.start();
    expect(service.state.lastCheckAt).toBe(recent);
  });

  it("is idempotent — repeated starts run the info load once", async () => {
    const infoImpl = vi.fn(async () => ({ kind: "dev", supportsInPlaceUpdate: false }));
    const { service } = makeService({ infoImpl });
    await service.start();
    await service.start();
    expect(infoImpl).toHaveBeenCalledTimes(1);
  });

  it("reports a failed installation-info load", async () => {
    const { service } = makeService({
      infoImpl: async () => {
        throw new Error("invoke denied");
      },
    });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(service.state.error).toContain("invoke denied");
  });
});

describe("createUpdateService — checkNow", () => {
  it("lands on upToDate when there is no update", async () => {
    const { service, persist } = makeService({ checkImpl: async () => null });
    await service.checkNow();
    expect(service.state.phase).toBe(UPDATE_PHASES.UpToDate);
    expect(service.state.update).toBe(null);
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it("does not persist a failed check (the next tick retries)", async () => {
    const { service, persist } = makeService({
      checkImpl: async () => {
        throw new Error("endpoint unreachable");
      },
    });
    await service.checkNow();
    expect(service.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(service.state.error).toContain("endpoint unreachable");
    expect(persist).not.toHaveBeenCalled();
  });

  it("classifies check failures by error kind", async () => {
    const missing = createUpdateService({
      checkImpl: async () => {
        throw new Error("Could not fetch a valid release JSON from the remote");
      },
    });
    await missing.checkNow();
    expect(missing.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(missing.state.errorKind).toBe("noFeed");
    expect(missing.state.failedAction).toBe("check");
    // The raw message stays available verbatim (details toggle).
    expect(missing.state.error).toBe("Could not fetch a valid release JSON from the remote");

    const network = createUpdateService({
      checkImpl: async () => {
        throw new Error("error sending request for url (https://example.invalid/update)");
      },
    });
    await network.checkNow();
    expect(network.state.errorKind).toBe("network");
    expect(network.state.failedAction).toBe("check");

    const unknown = createUpdateService({
      checkImpl: async () => {
        throw new Error("something nobody has seen before");
      },
    });
    await unknown.checkNow();
    expect(unknown.state.errorKind).toBe("unknown");
  });
});

describe("classifyUpdateError (PT-5)", () => {
  it("recognizes the common failure shapes", () => {
    expect(classifyUpdateError("Could not fetch a valid release JSON from the remote")).toBe("noFeed");
    expect(classifyUpdateError("error sending request for url (https://example.invalid/update)")).toBe("network");
    expect(classifyUpdateError("operation timed out")).toBe("network");
    expect(classifyUpdateError("dns error: network unreachable")).toBe("network");
    expect(classifyUpdateError("proxy connection refused")).toBe("network");
    expect(classifyUpdateError("invalid certificate: expired")).toBe("network");
    expect(classifyUpdateError("signature verification failed")).toBe("signature");
    expect(classifyUpdateError("expected value at line 1 column 1")).toBe("malformed");
    expect(classifyUpdateError("missing field `platforms`")).toBe("malformed");
    expect(classifyUpdateError("the platform `linux-x86_64` was not found in the response `platforms` object")).toBe("noTarget");
    expect(classifyUpdateError("Updater does not have any endpoints set.")).toBe("config");
    // PT-54: the pre-release channel's discovery can hit the API rate limit.
    expect(classifyUpdateError("GitHub API rate limit reached — it resets at 12:00:00")).toBe("rateLimit");
  });

  it("falls back to unknown for empty or unrecognizable messages", () => {
    expect(classifyUpdateError("")).toBe("unknown");
    expect(classifyUpdateError(null)).toBe("unknown");
    expect(classifyUpdateError("something nobody has seen before")).toBe("unknown");
  });
});

describe("createUpdateService — install", () => {
  // The real flow always calls start() first (it loads the installation
  // info the kind gates below depend on) — the tests follow it. A due
  // settings object makes start() run the first check.
  const dueSettings = { updateCheckInterval: "daily", lastUpdateCheckAt: null };

  it("downloads with progress, installs, and relaunches on Linux", async () => {
    const update = fakeUpdate();
    const relaunch = vi.fn(async () => {});
    const { service, snapshots } = makeService({
      settings: dueSettings,
      checkImpl: async () => update,
      relaunchImpl: relaunch,
    });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.Available);
    await service.install();
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(service.state.phase).toBe(UPDATE_PHASES.Installed);
    expect(relaunch).toHaveBeenCalledTimes(1);
    // The downloading snapshots carried accumulating byte counts.
    const downloading = snapshots.filter((s) => s.phase === UPDATE_PHASES.Downloading);
    expect(downloading.at(-1).progress).toEqual({ downloadedBytes: 100, totalBytes: 100 });
  });

  it("does not relaunch on Windows — the installer restarts the app", async () => {
    const update = fakeUpdate();
    const relaunch = vi.fn(async () => {});
    const { service } = makeService({
      settings: dueSettings,
      info: { kind: "windows", supportsInPlaceUpdate: true, requiresAdminPrompt: false },
      checkImpl: async () => update,
      relaunchImpl: relaunch,
    });
    await service.start();
    await service.install();
    expect(service.state.phase).toBe(UPDATE_PHASES.Installed);
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("refuses macOS installs until the warning is acknowledged (D2)", async () => {
    const update = fakeUpdate();
    const settings = { ...dueSettings, macosUpdatesAcknowledged: false };
    const { service } = makeService({
      settings,
      info: { kind: "macosUnsigned", supportsInPlaceUpdate: true, requiresAdminPrompt: false },
      checkImpl: async () => update,
    });
    await service.start();
    await service.install();
    expect(service.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(service.state.error).toContain("acknowledg");
    expect(update.downloadAndInstall).not.toHaveBeenCalled();

    // Acknowledged → the same flow proceeds.
    settings.macosUpdatesAcknowledged = true;
    await service.checkNow(); // re-arm the available phase after the failure
    await service.install();
    expect(service.state.phase).toBe(UPDATE_PHASES.Installed);
  });

  it("reports a failed download and never relaunches", async () => {
    const update = fakeUpdate({ fail: true });
    const relaunch = vi.fn(async () => {});
    const { service } = makeService({
      settings: dueSettings,
      checkImpl: async () => update,
      relaunchImpl: relaunch,
    });
    await service.start();
    await service.install();
    expect(service.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(service.state.error).toContain("download exploded");
    expect(service.state.progress).toBe(null);
    expect(service.state.failedAction).toBe("install");
    expect(service.state.errorKind).toBe("unknown");
    expect(relaunch).not.toHaveBeenCalled();
  });

  it("is a no-op when no update is available", async () => {
    const relaunch = vi.fn(async () => {});
    const { service } = makeService({
      settings: dueSettings,
      checkImpl: async () => null,
      relaunchImpl: relaunch,
    });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.UpToDate);
    await service.install();
    expect(service.state.phase).toBe(UPDATE_PHASES.UpToDate);
    expect(relaunch).not.toHaveBeenCalled();
  });
});

describe("createUpdateService — maybeCheck", () => {
  it("only checks when due and only from quiet phases", async () => {
    const check = vi.fn(async () => null);
    const settings = { updateCheckInterval: "daily", lastUpdateCheckAt: null };
    const { service } = makeService({ settings, checkImpl: check });

    await service.maybeCheck(); // due (never checked) → runs
    expect(check).toHaveBeenCalledTimes(1);

    settings.lastUpdateCheckAt = Date.now();
    await service.maybeCheck(); // fresh → skipped
    expect(check).toHaveBeenCalledTimes(1);

    // An available update is a quiet-enough signal already — no re-check.
    const update = fakeUpdate();
    check.mockResolvedValue(update);
    settings.lastUpdateCheckAt = null;
    await service.maybeCheck();
    expect(service.state.phase).toBe(UPDATE_PHASES.Available);
    await service.maybeCheck(); // already available → no further check
    expect(check).toHaveBeenCalledTimes(2);
  });
});

describe("normalizeUpdateChannel (PT-54)", () => {
  it("keeps preRelease and falls back to stable for anything else", () => {
    expect(normalizeUpdateChannel("preRelease")).toBe("preRelease");
    expect(normalizeUpdateChannel("stable")).toBe("stable");
    expect(normalizeUpdateChannel(undefined)).toBe("stable");
    expect(normalizeUpdateChannel(null)).toBe("stable");
    expect(normalizeUpdateChannel("beta")).toBe("stable");
    expect(normalizeUpdateChannel(42)).toBe("stable");
  });
});

describe("pickLatestReleaseTag (PT-54)", () => {
  const release = (tag, extra = {}) => ({
    tag_name: tag,
    draft: false,
    prerelease: false,
    published_at: "2026-12-20T00:00:00Z",
    created_at: "2026-12-19T00:00:00Z",
    assets: [{ name: "latest.json" }, { name: "PicTrain_1.0.0_amd64.deb" }],
    ...extra,
  });

  it("picks the newest published release — pre-releases included", () => {
    const releases = [
      release("v1.0.0", { published_at: "2026-12-20T00:00:00Z" }),
      release("v1.1.0-rc.1", { published_at: "2026-12-21T00:00:00Z", prerelease: true }),
      release("v1.1.0-rc.2", { published_at: "2026-12-22T00:00:00Z", prerelease: true }),
    ];
    expect(pickLatestReleaseTag(releases)).toBe("v1.1.0-rc.2");
  });

  it("returns a final when it is the newest — pre contains finals", () => {
    const releases = [
      release("v1.1.0-rc.4", { published_at: "2026-12-21T00:00:00Z", prerelease: true }),
      release("v1.1.0", { published_at: "2026-12-23T00:00:00Z" }),
    ];
    expect(pickLatestReleaseTag(releases)).toBe("v1.1.0");
  });

  it("skips drafts and releases without a manifest asset (D6)", () => {
    const releases = [
      release("v2.0.0", { draft: true, published_at: "2026-12-25T00:00:00Z" }),
      release("v1.1.0-rc.5", { published_at: "2026-12-24T00:00:00Z", assets: [{ name: "PicTrain.deb" }] }),
      release("v1.1.0-rc.4", { published_at: "2026-12-21T00:00:00Z", prerelease: true }),
    ];
    expect(pickLatestReleaseTag(releases)).toBe("v1.1.0-rc.4");
  });

  it("falls back to created_at when published_at is missing or invalid", () => {
    const releases = [
      { tag_name: "v1.0.0", draft: false, created_at: "2026-12-21T00:00:00Z", assets: [{ name: "latest.json" }] },
      { tag_name: "v0.9.0", draft: false, created_at: "not-a-date", published_at: "2026-12-30T00:00:00Z", assets: [{ name: "latest.json" }] },
    ];
    // v0.9.0's published_at is valid and newer → it wins despite the junk
    // created_at on the other entry.
    expect(pickLatestReleaseTag(releases)).toBe("v0.9.0");
    const both = [
      { tag_name: "v1.0.0", draft: false, created_at: "2026-12-21T00:00:00Z", assets: [{ name: "latest.json" }] },
      { tag_name: "v0.9.0", draft: false, created_at: "2026-12-19T00:00:00Z", assets: [{ name: "latest.json" }] },
    ];
    expect(pickLatestReleaseTag(both)).toBe("v1.0.0");
  });

  it("returns null for junk or empty input", () => {
    expect(pickLatestReleaseTag(null)).toBe(null);
    expect(pickLatestReleaseTag(undefined)).toBe(null);
    expect(pickLatestReleaseTag([])).toBe(null);
    expect(pickLatestReleaseTag([null, {}, { tag_name: "" }, { tag_name: "v1.0.0", draft: false, assets: null }])).toBe(null);
  });
});

describe("createUpdateService — release channels (PT-54)", () => {
  const dueSettings = { updateCheckInterval: "daily", lastUpdateCheckAt: null };

  it("discovers the tag for the pre-release channel and passes it to the check", async () => {
    const latestTag = vi.fn(async () => "v1.1.0-rc.2");
    const check = vi.fn(async () => null);
    const { service } = makeService({
      settings: { ...dueSettings, updateChannel: "preRelease" },
      checkImpl: check,
      latestTagImpl: latestTag,
    });
    await service.checkNow();
    expect(latestTag).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith({ channel: "preRelease", tag: "v1.1.0-rc.2" });
    expect(service.state.channel).toBe("preRelease");
  });

  it("never discovers on the stable channel", async () => {
    const latestTag = vi.fn(async () => "v1.1.0-rc.2");
    const check = vi.fn(async () => null);
    const { service } = makeService({ settings: dueSettings, checkImpl: check, latestTagImpl: latestTag });
    await service.checkNow();
    expect(latestTag).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledWith({ channel: "stable", tag: null });
    expect(service.state.channel).toBe("stable");
  });

  it("treats an unknown channel value as stable", async () => {
    const check = vi.fn(async () => null);
    const { service } = makeService({
      settings: { ...dueSettings, updateChannel: "beta" },
      checkImpl: check,
    });
    await service.checkNow();
    expect(check).toHaveBeenCalledWith({ channel: "stable", tag: null });
  });

  it("fails the check when discovery hits the API rate limit", async () => {
    const { service } = makeService({
      settings: { ...dueSettings, updateChannel: "preRelease" },
      latestTagImpl: async () => {
        throw new Error("GitHub API rate limit reached — it resets at 12:00:00");
      },
    });
    await service.checkNow();
    expect(service.state.phase).toBe(UPDATE_PHASES.Failed);
    expect(service.state.errorKind).toBe("rateLimit");
    expect(service.state.failedAction).toBe("check");
    expect(service.state.channel).toBe("preRelease");
  });

  it("channelChanged discards the offered update and re-checks on the new channel", async () => {
    const offered = fakeUpdate();
    offered.close = vi.fn(async () => {});
    let calls = 0;
    const check = vi.fn(async () => (++calls === 1 ? offered : null));
    // The settings stay on stable — channelChanged carries the new channel
    // explicitly (the settings file is not written when the radio fires).
    const settings = { ...dueSettings };
    const { service } = makeService({ settings, checkImpl: check });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.Available);

    await service.channelChanged("preRelease");
    // The old channel's offered update was released, and the re-check ran on
    // the passed channel (with discovery) — not on the settings value.
    expect(offered.close).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[1][0]).toEqual({ channel: "preRelease", tag: "v0.0.0-test" });
    expect(settings.updateChannel).toBe(undefined);
    expect(service.state.phase).toBe(UPDATE_PHASES.UpToDate);
    expect(service.state.update).toBe(null);
    expect(service.state.channel).toBe("preRelease");
  });

  it("channelChanged is a no-op on unsupported installations", async () => {
    const check = vi.fn(async () => null);
    const { service } = makeService({
      info: { kind: "packageManaged", supportsInPlaceUpdate: false, requiresAdminPrompt: false },
      checkImpl: check,
    });
    await service.start();
    expect(service.state.phase).toBe(UPDATE_PHASES.Unsupported);
    await service.channelChanged("preRelease");
    expect(check).not.toHaveBeenCalled();
    expect(service.state.phase).toBe(UPDATE_PHASES.Unsupported);
  });

  it("closes the previously offered update when a check replaces it", async () => {
    const first = fakeUpdate();
    first.close = vi.fn(async () => {});
    const second = fakeUpdate({ version: "1.3.0" });
    second.close = vi.fn(async () => {});
    let calls = 0;
    const check = vi.fn(async () => (++calls === 1 ? first : second));
    const { service } = makeService({ settings: dueSettings, checkImpl: check });
    await service.checkNow();
    expect(first.close).not.toHaveBeenCalled(); // nothing offered yet
    await service.checkNow(); // manual re-check while the update is offered
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(service.state.update.version).toBe("1.3.0");
  });

  it("discards a check that a channel switch superseded (generation guard)", async () => {
    const resolvers = [];
    const check = vi.fn(() => new Promise((resolve) => resolvers.push(resolve)));
    const settings = { updateCheckInterval: "off", lastUpdateCheckAt: null };
    const { service } = makeService({ settings, checkImpl: check });
    await service.start(); // supported, Idle — no check (off)

    const firstCheck = service.checkNow(); // check 1 in flight
    const changed = service.channelChanged("preRelease"); // supersedes check 1; check 2 in flight

    resolvers[0](null); // the stale check completes first
    await firstCheck;
    expect(service.state.phase).toBe(UPDATE_PHASES.Checking); // its result was discarded

    resolvers[1](null); // the newer check completes
    await changed;
    expect(service.state.phase).toBe(UPDATE_PHASES.UpToDate);
    expect(check).toHaveBeenCalledTimes(2);
    expect(check.mock.calls[1][0].channel).toBe("preRelease");
  });
});
