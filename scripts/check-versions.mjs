#!/usr/bin/env node
// check-versions — verify all four version files agree (PT-29, D6).
//
// The version lives in four places:
//   package.json               ("version")
//   src-tauri/Cargo.toml       ([package] version = "...")
//   src-tauri/tauri.conf.json  ("version")
//   src-tauri/Cargo.lock       ([[package]] name = "pictrain" -> version)
//
// Usage: npm run check:versions
// Success: silent, exit 0 (the pre-commit hook runs this on every commit).
// Mismatch: prints all four versions, exit 1.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => readFileSync(join(root, f), "utf8");

function packageJsonVersion() {
  return JSON.parse(read("package.json")).version;
}

function tauriConfVersion() {
  return JSON.parse(read("src-tauri/tauri.conf.json")).version;
}

function cargoTomlVersion() {
  let section = "";
  for (const line of read("src-tauri/Cargo.toml").split("\n")) {
    const sec = line.match(/^\[([^\]]+)\]/);
    if (sec) {
      section = sec[1];
      continue;
    }
    if (section === "package") {
      const v = line.match(/^version = "([^"]+)"/);
      if (v) return v[1];
    }
  }
  throw new Error("src-tauri/Cargo.toml: [package] has no `version` line");
}

function cargoLockVersion() {
  // Blocks are split on [[package]] headers; the first block is the
  // lockfile header (no name) and is skipped by the name test.
  for (const block of read("src-tauri/Cargo.lock").split(/^\[\[package\]\]$/m)) {
    if (/^name = "pictrain"$/m.test(block)) {
      const v = block.match(/^version = "([^"]+)"/m);
      if (v) return v[1];
    }
  }
  throw new Error('src-tauri/Cargo.lock: no [[package]] named "pictrain"');
}

const sources = [
  ["package.json", packageJsonVersion],
  ["src-tauri/Cargo.toml", cargoTomlVersion],
  ["src-tauri/tauri.conf.json", tauriConfVersion],
  ["src-tauri/Cargo.lock", cargoLockVersion],
];

const versions = [];
for (const [name, fn] of sources) {
  try {
    versions.push([name, fn()]);
  } catch (e) {
    console.error(`check-versions: ${e.message}`);
    process.exit(1);
  }
}

const baseline = versions[0][1];
const mismatches = versions.filter(([, v]) => v !== baseline);
if (mismatches.length > 0) {
  console.error("check-versions: version mismatch —");
  for (const [name, v] of versions) {
    console.error(`  ${name}: ${v}${v === baseline ? "" : "   <-- different"}`);
  }
  console.error("fix: npm run release:version -- <version>, or revert the stray edit");
  process.exit(1);
}
// Success is silent by contract (the pre-commit hook runs this on every
// commit; exit code 0 means all four files agree).
