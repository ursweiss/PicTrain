#!/usr/bin/env node
// release-changelog — render the changelog as it must look at the
// release commit (PT-29, D4/D5).
//
// Usage: npm run release:changelog -- X.Y.Z[-rc.N]
//
// Writes CHANGELOG.md with the new version's section (everything since
// the last stable tag — RC tags fold in per cliff.toml's ignore_tags,
// so the final release lists the whole cycle) followed by the older
// stable sections. Pre-tag, this matches what the post-tag full
// regeneration (`npm run changelog`) produces — the tag carries an
// up-to-date changelog.
//
// Mechanism (verified semantics): `git cliff <root>..HEAD --tag
// v<version> --output CHANGELOG.md` — a RANGE buckets by in-range tags,
// the trailing bucket gets the --tag label, ignored tags fold into it.
// Run it AFTER `npm run release:version -- X.Y.Z` (the runbook order).
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Same shape as bump-version.mjs: X.Y.Z with optional -prerelease.
const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function fail(msg) {
  console.error(`release:changelog: ${msg}`);
  process.exit(1);
}

const target = process.argv[2];
if (target === "--help" || target === "-h") {
  console.log(
    "Usage: npm run release:changelog -- <version>   (e.g. 1.0.0, 1.0.0-rc.1)",
  );
  process.exit(0);
}
if (!target) fail("missing version — usage: npm run release:changelog -- <version>");
if (!SEMVER.test(target)) {
  fail(
    `invalid version "${target}" — expected X.Y.Z with optional -prerelease (e.g. 1.0.0-rc.1)`,
  );
}

// Root commit — the range covers the whole history; cliff.toml's
// tag_pattern + ignore_tags decide which sections render.
const rootCommit = spawnSync("git", ["rev-list", "--max-parents=0", "HEAD"], {
  cwd: root,
  encoding: "utf8",
});
if (rootCommit.status !== 0) fail("could not determine the root commit");
const sha = rootCommit.stdout.trim();

const out = spawnSync(
  "git",
  ["cliff", `${sha}..HEAD`, "--tag", `v${target}`, "--output", "CHANGELOG.md"],
  { cwd: root, encoding: "utf8" },
);
if (out.status !== 0) {
  const err = (out.stderr || out.stdout || "").trim();
  if (err) console.error(err);
  fail(
    "git cliff failed (is git-cliff installed? cargo install git-cliff --version 2.14.2 --locked)",
  );
}

console.log(`release:changelog: CHANGELOG.md updated for v${target}`);
console.log("Next (PT-29 runbook): review, then the P3 proposal (commit + tag + push).");
