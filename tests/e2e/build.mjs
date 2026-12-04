#!/usr/bin/env node
// Builds the release binary used by the E2E suite.
//
// Steps:
//   1. Generate the fixture folder (pure Node, no binary assets).
//   2. Build the frontend bundle (cargo build does NOT run beforeBuildCommand).
//   3. Build the release binary with the wdio feature.
//
// Window visibility (test-only — production builds are unaffected):
//   - Default (background): the main window is created HIDDEN (visible: false)
//     via a TAURI_CONFIG override, so the window cannot steal focus, appear in
//     the taskbar, or take keystrokes while you work in parallel. The embedded
//     WebDriver server still drives the webview via JS injection, which does
//     not depend on visibility or focus.
//   - Foreground: set E2E_FOREGROUND=1 (or use `npm run test:e2e:foreground`)
//     to build with the default config — a visible, focused window — so you
//     can watch the tests run and inspect what is happening.
//
// The TAURI_CONFIG override is passed to cargo via the environment, and
// tauri-build tracks it (rerun-if-env-changed=TAURI_CONFIG), so toggling the
// mode rebuilds the binary automatically.

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

const foreground = ["1", "true", "yes", "on"].includes(
  (process.env.E2E_FOREGROUND || "").toLowerCase(),
);

console.log(
  `[e2e build] mode: ${foreground ? "foreground (visible window)" : "background (hidden window)"}`,
);

// 1. Fixture
const fixture = spawnSync("node", ["tests/e2e/fixtures/generate.mjs"], {
  cwd: repoRoot,
  stdio: "inherit",
});
if (fixture.status !== 0) {
  process.exit(fixture.status ?? 1);
}

// 2. Build the frontend — cargo build does NOT run beforeBuildCommand, so
// the embedded frontend would stay stale otherwise.
const frontend = spawnSync("npm", ["run", "build"], {
  cwd: repoRoot,
  stdio: "inherit",
});
if (frontend.status !== 0) {
  process.exit(frontend.status ?? 1);
}

// 3. Build
const args = [
  "build",
  "--release",
  "--features",
  "tauri/custom-protocol,wdio",
  "--manifest-path",
  "src-tauri/Cargo.toml",
];

const env = { ...process.env };
if (!foreground) {
  // Window created but never shown: cannot steal focus, appear in the
  // taskbar, or take keystrokes during the run.
  env.TAURI_CONFIG = JSON.stringify({
    app: {
      windows: [
        { title: "PicTrain", width: 1280, height: 800, visible: false },
      ],
    },
  });
}

const build = spawnSync("cargo", args, {
  cwd: repoRoot,
  env,
  stdio: "inherit",
});
process.exit(build.status ?? 1);
