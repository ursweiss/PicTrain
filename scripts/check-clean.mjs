#!/usr/bin/env node
// check-clean — keeps the build warning-free.
//
// - Rust: `cargo clippy --all-targets -- -D warnings` — any warning fails.
// - Frontend: `npm run build` output is scanned for warning/info-level
//   patterns (e.g. `[INEFFECTIVE_DYNAMIC_IMPORT]`) — any match fails.
//
// Run via: npm run check:clean
//
// The frontend scan is intentionally simple: vite has no "fail on warnings"
// option, so this greps the build output for the warning classes we care
// about. A new vite version that emits a new info message will trip this —
// look at the line, fix the cause, and update the patterns only if the
// message is genuinely benign.

import { spawnSync } from "node:child_process";

const failures = [];

console.log("[check:clean] cargo clippy --all-targets -- -D warnings…");
const clippy = spawnSync(
  "cargo",
  [
    "clippy",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--all-targets",
    "--",
    "-D",
    "warnings",
  ],
  { encoding: "utf8" },
);
if (clippy.status !== 0) {
  if (clippy.stdout) console.error(clippy.stdout);
  if (clippy.stderr) console.error(clippy.stderr);
  failures.push("cargo clippy failed (warnings are treated as errors)");
}

console.log("[check:clean] vite build (scanning output)…");
const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
const build = spawnSync(npmCmd, ["run", "build"], { encoding: "utf8" });
const output = `${build.stdout ?? ""}${build.stderr ?? ""}`;
if (build.status !== 0) {
  if (output) console.error(output);
  failures.push("vite build failed");
}

const PATTERNS = [
  /INEFFECTIVE_DYNAMIC_IMPORT/i,
  /\bwarning\b/i,
  /\bWARN\b/,
  /\bdeprecated\b/i,
  /\bdeprecat/i,
];
const hits = output
  .split("\n")
  .map((line) => line.trim())
  .filter(
    (line) =>
      line.length > 0 &&
      !/^npm notice/.test(line) &&
      PATTERNS.some((p) => p.test(line)),
  );
if (hits.length > 0) {
  console.error(hits.join("\n"));
  failures.push(`vite build emitted ${hits.length} warning/info line(s)`);
}

if (failures.length > 0) {
  console.error(`\n[check:clean] ✗ ${failures.join("; ")}`);
  process.exit(1);
}
console.log("[check:clean] ✓ clean");
