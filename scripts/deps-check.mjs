#!/usr/bin/env node
// deps-check — read-only dependency report (PT-29, D7).
//
// Sections:
//   1. npm outdated          — JS deps: current / wanted / latest
//   2. cargo outdated        — Rust deps: current / compatible / latest
//   3. Exact pins (=x.y.z)   — every pinned crate vs the latest stable and
//                              pre-release (crates.io API; cargo info as
//                              fallback — it only reports the absolute
//                              latest, where alphas would masquerade as
//                              updates)
//   4. Pinned dev tools      — cargo-installed tools (AGENTS.md dev-tool
//                              note) vs their latest published versions
//   5. cargo update --dry-run — what a lockfile-only update would do
//                              within the Cargo.toml ranges (writes nothing;
//                              note: cargo writes this to stderr)
//   6. cargo audit             — RUSTSEC advisories against the COMMITTED
//                              lockfile (--file; cargo never touches the
//                              project), incl. malicious-code removals
//                              (PT-36 ①; dev tool, pinned — devTools below)
//   7. npm audit               — GHSA advisories for the JS tree (PT-36 ①)
//   8. npm audit signatures    — registry signatures + Sigstore provenance
//                              attestations (PT-36 ③): invalid signatures =
//                              finding; missing provenance = informational
//
// Usage: npm run deps:check
// The report is automatic; the change is never automatic — applying
// updates is an instructed step (chore(deps) commits; exact pins only
// with dedicated instruction + re-validation). Preview: npm run deps:dry-run
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function run(cmd, args, opts = {}) {
  return spawnSync(cmd, args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    ...opts,
  });
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

// Latest versions of a crate: { stable, pre } from the crates.io API
// (max_stable_version / max_version). Fallback: `cargo info` (absolute
// latest only — classified as stable or pre by the presence of "-").
async function crateVersions(name) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10_000);
    const res = await fetch(`https://crates.io/api/v1/crates/${name}`, {
      headers: { "User-Agent": "PicTrain-deps-check (PT-29)" },
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return {
      stable: data.crate?.max_stable_version ?? "?",
      pre: data.crate?.max_version ?? "?",
    };
  } catch {
    const info = run("cargo", ["info", name]);
    if (info.status !== 0) return { stable: "?", pre: "?" };
    const v = (info.stdout.match(/^version:\s*(\S+)/m) || [])[1] ?? "?";
    return v === "?" ? { stable: "?", pre: "?" } : v.includes("-")
      ? { stable: "?", pre: v }
      : { stable: v, pre: v };
  }
}

// One line of a pins-style table: name, current (bare version for the
// comparison), verdict, and a `=`-prefix flag for Cargo.toml pins.
function pinLine(name, current, versions, { pinned = false } = {}) {
  const { stable, pre } = versions;
  let verdict;
  if (stable === "?") verdict = "?";
  else if (stable === current) verdict = "current";
  else verdict = "UPDATE (stable)";
  const shown = pinned ? `=${current}` : current;
  const preNote = pre !== "?" && pre !== stable ? `  pre ${pre}` : "";
  return `  ${name.padEnd(22)} ${shown.padEnd(10)} stable ${stable.padEnd(10)}${preNote.padEnd(22)} ${verdict}`;
}

async function main() {
  // 1. npm outdated ----------------------------------------------------------
  section("npm outdated (JS dependencies)");
  // npm outdated exits 1 when something is outdated — that is the signal,
  // not an error; the table goes to stdout either way.
  const npmOut = run("npm", ["outdated", "--long"]);
  if (npmOut.stdout.trim()) {
    console.log(npmOut.stdout.trimEnd());
  } else {
    console.log(
      "nothing outdated within package.json ranges — note: every dep here is exact-pinned, so `wanted` never moves; see `latest` for the gap",
    );
  }

  // 2. cargo outdated ---------------------------------------------------------
  section("cargo outdated (Rust dependencies)");
  const cargoOut = run("cargo", ["outdated"], { cwd: join(root, "src-tauri") });
  if (cargoOut.error) {
    console.log(
      "cargo-outdated not installed — cargo install cargo-outdated --version 0.20.0 --locked (dev-only tool)",
    );
  } else {
    const out = (cargoOut.stdout || "").trim();
    console.log(out || "everything up to date");
    if (cargoOut.stderr) console.error(cargoOut.stderr.trim());
  }

  // 3. Exact pins vs latest ---------------------------------------------------
  section("Exact pins (=x.y.z in src-tauri/Cargo.toml) vs latest published");
  const cargoToml = readFileSync(join(root, "src-tauri/Cargo.toml"), "utf8");
  const pins = [];
  const inline = /([\w-]+)\s*=\s*\{[^}]*?version\s*=\s*"=([^"]+)"/g;
  let m;
  while ((m = inline.exec(cargoToml))) pins.push([m[1], m[2]]);
  const bare = /^([\w-]+)\s*=\s*"=([^"]+)"/gm;
  while ((m = bare.exec(cargoToml))) {
    if (!pins.some(([n]) => n === m[1])) pins.push([m[1], m[2]]);
  }
  if (pins.length === 0) {
    console.log("  (no exact pins found)");
  }
  for (const [name, pin] of pins) {
    console.log(pinLine(name, pin, await crateVersions(name), { pinned: true }));
  }

  // 4. Pinned dev tools --------------------------------------------------------
  // Keep in sync with the dev-tool note in AGENTS.md.
  section("Pinned dev tools (cargo-installed)");
  const devTools = [
    ["cargo-llvm-cov", "0.9.3"],
    ["cargo-outdated", "0.20.0"],
    ["git-cliff", "2.14.2"],
    ["cargo-audit", "0.23.0"],
  ];
  for (const [name, pin] of devTools) {
    console.log(pinLine(name, pin, await crateVersions(name)));
  }

  // 5. cargo update --dry-run ---------------------------------------------------
  section("cargo update --dry-run (lockfile-only, within Cargo.toml ranges)");
  const upd = run("cargo", ["update", "--dry-run"], { cwd: join(root, "src-tauri") });
  // cargo writes its progress AND the update list to stderr — merge both.
  const updOut = [upd.stdout, upd.stderr].filter(Boolean).join("").trim();
  console.log(updOut || "(nothing to update within ranges)");

  // 6. cargo audit (RUSTSEC advisories) ------------------------------------------
  // PT-36 ①: detection layer for known vulnerabilities AND malicious-code
  // removals (RustSec files "contained malicious code" advisories for crates
  // pulled from crates.io). --file audits the COMMITTED lockfile without
  // letting cargo touch the project. Findings are report material: this
  // script never fails on them (PT-29 D7 semantics) — a finding means a
  // proposal to fix via the normal, instructed update path.
  section("Security advisories — Rust (cargo audit / RUSTSEC)");
  const audit = run("cargo", ["audit", "--file", join("src-tauri", "Cargo.lock")]);
  if (audit.error) {
    console.log(
      "cargo-audit not installed — cargo install cargo-audit --version 0.23.0 --locked (dev-only tool)",
    );
  } else {
    // cargo audit exits 1 when advisories are found — that is the signal,
    // not an error; the report goes to stdout either way.
    const out = [audit.stdout, audit.stderr].filter(Boolean).join("").trim();
    console.log(out || "no known advisories (RUSTSEC) for the locked dependency tree");
  }

  // 7. npm audit (GHSA advisories) ------------------------------------------------
  // PT-36 ①: the same detection layer for the JS tree (GitHub Advisory DB —
  // RustSec advisories are imported there too). Non-zero exit = findings:
  // report material, never a script failure.
  section("Security advisories — npm (npm audit / GHSA)");
  const npmAudit = run("npm", ["audit"]);
  const npmAuditOut = [npmAudit.stdout, npmAudit.stderr].filter(Boolean).join("").trim();
  console.log(npmAuditOut || "no known advisories for the JS dependency tree");

  // 8. npm audit signatures (registry signatures + provenance) --------------------
  // PT-36 ③: verifies registry signatures (universal — every npm package
  // version has one) and Sigstore provenance attestations (where published)
  // for the installed tree. READING THE REPORT: failed/invalid signatures =
  // finding (high signal — possible tampering, investigate); missing
  // signatures/provenance = informational (common in the long tail — never
  // fail on absence). Needs node_modules (npm ci first).
  section("Registry signatures — npm (npm audit signatures)");
  const sigs = run("npm", ["audit", "signatures"]);
  if (sigs.error) {
    console.log("npm audit signatures could not run — " + sigs.error.message);
  } else {
    const out = [sigs.stdout, sigs.stderr].filter(Boolean).join("").trim();
    console.log(out || "(no output)");
    console.log(
      "  reading: invalid/failed signatures = finding (investigate); missing provenance = informational",
    );
  }

  console.log(
    "\nPolicy (PT-29 D7): report automatic, change never automatic — applying updates\n" +
      "is an instructed step (chore(deps) commits); exact pins change only with dedicated\n" +
      "instruction + re-validation. Sandboxed preview: npm run deps:dry-run\n" +
      "Advisory/signature findings (§6–8): report material — fix via the normal\n" +
      "instructed update path, never automatically. Continuous notification between\n" +
      "releases: Dependabot alerts (repo settings; PT-36).",
  );
}

main();
