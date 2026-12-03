// WebdriverIO config for PicTrain GUI E2E tests — LANDING screen path.
//
// Same embedded-WebDriver setup as wdio.conf.js, but the app is launched
// with NO CLI arguments, so it renders the landing screen (dark empty state,
// Open button, OR divider, Drag & Drop hint). Used to verify the app opens
// and renders cleanly on the live desktop.

import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BINARY = path.resolve(__dirname, "src-tauri", "target", "release", "pictrain");

export const config = {
  runner: "local",
  maxInstances: 1,
  maxInstancesPerCapability: 1,
  specs: ["./tests/e2e/landing.e2e.js"],

  services: [
    [
      "@wdio/tauri-service",
      {
        appBinaryPath: BINARY,
        driverProvider: "embedded",
        embeddedPort: 4446, // different port — both specs may run in sequence
        startTimeout: 120000,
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
