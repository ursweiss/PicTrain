import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vitest/config";

// https://vite.dev/config/
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  envPrefix: ["VITE_", "TAURI_"],
  build: {
    target: "es2021",
    outDir: "dist",
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      // Count every source file (not just those imported during the run) so
      // an untested file shows up at 0% and fails the gate; test files are
      // excluded so they cannot inflate the numbers.
      include: ["src/**/*.js"],
      exclude: ["**/*.test.js"],
      // Documented floor: target 80–90%, hard floor 70% (see docs/testing.md).
      // Branches stay at 70 — it is the weakest metric (~77% today).
      thresholds: {
        statements: 80,
        branches: 70,
        functions: 80,
        lines: 80,
      },
    },
  },
});
