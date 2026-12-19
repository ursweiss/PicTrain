#!/usr/bin/env node
// bump-version — set the app version in all files at once (PT-29, D6).
//
// Usage: npm run release:version -- <version>   (e.g. 1.0.0-rc.1, 1.0.0)
//
// What it does:
//   1. Validates <version> (X.Y.Z with optional -prerelease suffix).
//   2. Refuses on a dirty tree, on a no-op bump, or when the current
//      versions disagree across files (check-versions first).
//   3. Writes the version into package.json, src-tauri/Cargo.toml and
//      src-tauri/tauri.conf.json — targeted line edits, no reformatting.
//   4. Syncs src-tauri/Cargo.lock via `cargo metadata`.
//   5. Re-runs check-versions and prints a summary + `git diff --stat`.
//
// It never commits, tags or pushes — those are separate, approved steps
// (PT-29 D11). After the bump: review, commit as `chore(release): vX.Y.Z`,
// tag vX.Y.Z.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const p = (f) => join(root, f);

// X.Y.Z with an optional -prerelease suffix (e.g. 1.0.0-rc.1). Build
// metadata (+…) is deliberately not accepted — releases don't use it.
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function fail(msg) {
  console.error(`release:version: ${msg}`);
  process.exit(1);
}

function checkVersions() {
  return spawnSync(process.execPath, [p("scripts/check-versions.mjs")], {
    encoding: "utf8",
  });
}

function main() {
  const target = process.argv[2];
  if (target === "--help" || target === "-h") {
    console.log(
      "Usage: npm run release:version -- <version>   (e.g. 1.0.0, 1.0.0-rc.1)",
    );
    return;
  }
  if (!target) fail("missing version — usage: npm run release:version -- <version>");
  if (!SEMVER.test(target)) {
    fail(
      `invalid version "${target}" — expected X.Y.Z with optional -prerelease (e.g. 1.0.0-rc.1)`,
    );
  }

  // Refuse on a dirty tree — the bump must be the only change in the
  // release commit.
  const status = spawnSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  });
  if (status.status !== 0) fail("git status failed");
  if (status.stdout.trim() !== "") {
    fail("working tree is dirty — commit or stash first");
  }

  // All files must currently agree before bumping.
  const pre = checkVersions();
  if (pre.status !== 0) {
    if (pre.stderr) console.error(pre.stderr);
    fail("current versions disagree across files — fix that first");
  }

  const pjPath = p("package.json");
  const current = JSON.parse(readFileSync(pjPath, "utf8")).version;
  if (current === target) fail(`already at ${target} — nothing to do`);

  // 1. package.json — first top-level "version" line (targeted edit).
  let pj = readFileSync(pjPath, "utf8");
  pj = pj.replace(/^(\s*"version":\s*")([^"]+)(")/m, `$1${target}$3`);
  writeFileSync(pjPath, pj);

  // 2. src-tauri/Cargo.toml — the `version` line inside [package]
  //    (dependency versions are inline `{ version = … }` and never match).
  const ctPath = p("src-tauri/Cargo.toml");
  let section = "";
  let replaced = false;
  const ct = readFileSync(ctPath, "utf8")
    .split("\n")
    .map((line) => {
      const sec = line.match(/^\[([^\]]+)\]/);
      if (sec) {
        section = sec[1];
        return line;
      }
      if (!replaced && section === "package") {
        const v = line.match(/^version = "[^"]+"/);
        if (v) {
          replaced = true;
          return line.replace(v[0], `version = "${target}"`);
        }
      }
      return line;
    })
    .join("\n");
  if (!replaced) fail("no [package] `version` line found in src-tauri/Cargo.toml");
  writeFileSync(ctPath, ct);

  // 3. src-tauri/tauri.conf.json — first "version" line (targeted edit).
  const tcPath = p("src-tauri/tauri.conf.json");
  let tc = readFileSync(tcPath, "utf8");
  tc = tc.replace(/^(\s*"version":\s*")([^"]+)(")/m, `$1${target}$3`);
  writeFileSync(tcPath, tc);

  // Safety net: both JSON files must parse and carry the new version.
  if (JSON.parse(readFileSync(pjPath, "utf8")).version !== target) {
    fail("package.json edit failed verification");
  }
  if (JSON.parse(readFileSync(tcPath, "utf8")).version !== target) {
    fail("tauri.conf.json edit failed verification");
  }

  // 4. Sync Cargo.lock (cargo rewrites the pictrain entry).
  const meta = spawnSync(
    "cargo",
    ["metadata", "--format-version", "1", "--manifest-path", p("src-tauri/Cargo.toml")],
    { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] },
  );
  if (meta.status !== 0) {
    fail(`cargo metadata failed — Cargo.lock not synced:\n${meta.stderr}`);
  }

  // 5. Verify all four files now agree (includes Cargo.lock).
  const post = checkVersions();
  if (post.status !== 0) {
    if (post.stderr) console.error(post.stderr);
    fail("post-bump consistency check FAILED — inspect the diff");
  }

  console.log(`release:version: ${current} -> ${target}`);
  console.log("  package.json, src-tauri/Cargo.toml, src-tauri/tauri.conf.json, src-tauri/Cargo.lock");
  const diff = spawnSync("git", ["diff", "--stat"], { cwd: root, encoding: "utf8" });
  if (diff.stdout) console.log(diff.stdout.trimEnd());
  console.log(
    `\nNext (PT-29 runbook): review, commit as "chore(release): v${target}", tag v${target}.`,
  );
}

main();
