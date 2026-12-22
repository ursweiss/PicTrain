#!/usr/bin/env node
// disk-check — fast, read-only report of src-tauri/target size vs a limit.
//
// cargo never garbage-collects target/, so it grows over time: stale
// build dirs from feature/profile combinations and lockfile drift
// accumulate (this is how it once reached ~100G). This script is the
// cheap early-warning half of the disk-hygiene routine — it only
// measures, never deletes. The cleanup half is `npm run clean:target`
// (a full `cargo clean`), run rarely and only after confirmation.
// Full workflow: docs/development.md "Disk hygiene".
//
// Usage: npm run disk
// Exit 0 — under the limit (or no target dir yet).
// Exit 1 — over the limit (the agent asks the maintainer before cleanup).

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const targetDir = join(root, "src-tauri", "target");
// Limit in GiB. Override with PICTRAIN_DISK_LIMIT_GIB to tune (or to
// test the over-limit path) without editing this file.
const limitEnv = Number(process.env.PICTRAIN_DISK_LIMIT_GIB);
const LIMIT_GIB = Number.isFinite(limitEnv) && limitEnv > 0 ? limitEnv : 25;
const LIMIT_BYTES = LIMIT_GIB * 1024 ** 3;

// On-disk size of a directory tree, measured the way `du` does: the sum
// of st_blocks * 512 per file (apparent size where blocks are not
// reported). Symlinks are skipped; entries that vanish mid-walk are
// ignored. This only walks the tree — no build, no deletion.
function dirBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    let entries;
    try {
      entries = readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else {
        try {
          const st = statSync(full);
          total += st.blocks > 0 ? st.blocks * 512 : st.size;
        } catch {
          // vanished mid-walk — skip
        }
      }
    }
  }
  return total;
}

const gib = (bytes) => (bytes / 1024 ** 3).toFixed(2);

if (!existsSync(targetDir)) {
  console.log(`[disk] src-tauri/target: absent (limit ${LIMIT_GIB} GiB) — OK`);
  process.exit(0);
}

const bytes = dirBytes(targetDir);
if (bytes > LIMIT_BYTES) {
  console.log(
    `[disk] src-tauri/target: ${gib(bytes)} GiB of ${LIMIT_GIB} GiB — OVER LIMIT`,
  );
  console.error(
    "[disk] cleanup is a full `cargo clean` (the next build recompiles, ~1-2 min here). " +
      "Preview first: cargo clean --manifest-path src-tauri/Cargo.toml --dry-run — " +
      "then, with the maintainer's OK: npm run clean:target",
  );
  process.exit(1);
}
console.log(`[disk] src-tauri/target: ${gib(bytes)} GiB of ${LIMIT_GIB} GiB — OK`);
