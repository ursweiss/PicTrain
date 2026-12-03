// WebdriverIO config for PicTrain GUI E2E tests — VIEWER path.
//
// The app is launched as a real window on the live desktop; the embedded
// WebDriver server inside the app (tauri-plugin-wdio-webdriver, debug builds
// only) is driven over HTTP — no X11, no external driver, no display access.
// The app is launched with the generated fixture folder as a CLI argument so
// the viewer path is exercised end-to-end. See AGENTS.md ("GUI testing").
//
// Run: npm run test:e2e
// Requires: `cargo build` (debug binary) — the `pretest:e2e` hook generates
// the fixture folder.

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.resolve(__dirname, "tests", "e2e", ".fixtures", "photos");
const BINARY = path.resolve(__dirname, "src-tauri", "target", "release", "pictrain");

export const config = {
  runner: "local",
  maxInstances: 1,
  maxInstancesPerCapability: 1,
  specs: ["./tests/e2e/viewer.e2e.js"],

  services: [
    [
      "@wdio/tauri-service",
      {
        appBinaryPath: BINARY,
        driverProvider: "embedded",
        appArgs: [FIXTURE_DIR],
        embeddedPort: 4445,
        startTimeout: 120000, // embedded server can take a while to come up
        commandTimeout: 30000,
        captureBackendLogs: false,
        captureFrontendLogs: false,
      },
    ],
  ],

  capabilities: [
    {
      browserName: "tauri",
      "tauri:options": {
        application: BINARY,
        args: [FIXTURE_DIR],
      },
    },
  ],

  logLevel: "info",
  bail: 0,

  framework: "mocha",
  mochaOpts: {
    ui: "bdd",
    timeout: 180000,
  },

  reporters: ["spec"],
};
