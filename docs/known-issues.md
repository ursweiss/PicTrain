# Known issues — platform limitations and revisit tracking

A durable log of platform-level issues that are **understood but not fixable
in the current stack**. The point of this file: when a dependency, toolkit or
compositor changes, there is a ready-made checklist of what to re-test and
what the answer was — instead of re-investigating from zero. It is also the
place where future "we noticed X on platform Y" findings land first, with
status and revisit conditions, so nothing is only in someone's head or in a
closed ticket. Platform mechanisms with durable decisions are recorded in
[adr/](adr/README.md) — e.g. ADR-00008 (single-instance socket hand-off).

How to use it:

- **Adding an entry**: copy the template at the bottom, give the issue a short
  id, and keep every claim backed by a command or a source link — this file is
  only trustworthy while its evidence is reproducible.
- **Re-checking**: when tao/tauri/wry/GTK/Qt/Electron or a compositor gets
  updated (or a stack migration is considered), walk the OPEN entries and run
  their *re-check recipe*. If the recipe now passes, the entry can be closed
  and the fix implemented; if not, record the new evidence. Three mechanisms
  need re-validation on any stack upgrade even when no entry is touched — the
  hidden-window E2E override, the single-instance socket hand-off, and the
  E2E command-latency assumption (checklist: release.md "Dependency review").
- **Statuses**: `OPEN` (understood, workaround-free limitation), `MITIGATED`
  (a partial workaround exists and is documented), `CLOSED` (fixed or no
  longer applicable — keep the entry, it is history).

---

## KI-1 — Wayland app switcher shows the generic "W" icon (OPEN, PIC-2)

**Affected**: Linux + Wayland (verified on KDE Plasma 6.8 / KWin; the mechanism
is compositor-independent — GNOME Shell matches the same way). Not X11, not
macOS/Windows. Stack: Tauri 2.13 / tao 0.38 / GTK3 (3.24).

**Symptom**: the app switcher ("Walk Through Windows" / "Toggle Overview",
Alt+Tab / Meta+Tab) shows the PicTrain window preview and title correctly but
the large icon below is the generic orange "W" Wayland fallback. Titlebar
icon, menu entry and "Open with" are correct.

**How KWin picks the icon** (KDE/kwin source): precedence
1. client-provided icon via the `xdg_toplevel_icon_v1` protocol,
2. icon of the `.desktop` file matched by the surface's xdg `app_id`
   (`XdgToplevelWindow::handleAppIdChanged` → `<app_id>.desktop`),
3. themed `wayland` fallback icon. There is no path from xdg activation
   tokens / startup notification to the window icon.

**Why not fixable on this stack** (all verified 2026-12-21):

- GTK3 never sends `xdg_toplevel.set_app_id`: `WAYLAND_DEBUG=1` on a build
  with `app.enableGTKAppId: true` active shows `set_parent`/`set_title` only;
  the flag's only visible effect is the `com.pictrain.viewer` name on the
  session bus (GApplication). `libgdk-3.so` exports no app_id or icon-protocol
  API (only getters such as `gdk_wayland_display_get_wl_display`).
- The icon protocol (`xdg_toplevel_icon_manager_v1`, advertised by KWin as
  global 44) cannot be used from our process either: Wayland objects are
  per-connection, and GTK's internal connection (registry, xdg_surface
  proxies) is not exposed — only opaque `wl_surface*` / `wl_display*`
  pointers. Raw-libwayland FFI against a second connection cannot reference
  another connection's surface.
- tao 0.38.0 is the latest release with no app_id / icon-protocol work; the
  gtk-rs GTK3 bindings are unmaintained (RUSTSEC-2024-0415), so no upstream
  fix is imminent.
- Toolkits that set their own Wayland identity (Qt via F3D-lineage apps,
  Chromium/Electron) do not hit this — they are not alternatives for PicTrain,
  only evidence the limitation is stack-specific.

**What was tried and rejected**: `app.enableGTKAppId: true` — inert
for the app_id on GTK3, added a session-bus registration and a race where a
forwarded activate re-runs setup and opened a blank window; removed.
Single-instance semantics and the `%F` hand-off live in
`src-tauri/src/single_instance.rs` and are independent of any of this.
Per-user KWin window rules/scripts — not product-grade. Raw FFI — see above.

**Revisit conditions** (any one reopens the question):

- a tao/tauri/wry release that sets the xdg app_id or implements
  `xdg_toplevel_icon_manager_v1` on the GTK backend;
- a stack migration off GTK3 (tauri 3 / GTK4 backend) — check what the new
  toolkit sends;
- a compositor change in how it resolves window icons.

**Re-check recipe**:

```bash
# 1. Does the client send an app_id or an icon? (run ~8 s, window flashes)
WAYLAND_DEBUG=1 ./src-tauri/target/release/pictrain 2>&1 \
  | grep -E "set_app_id|toplevel_icon" | head
# 2. Does the compositor still advertise the icon protocol?
WAYLAND_DEBUG=1 ./src-tauri/target/release/pictrain 2>&1 \
  | grep -o '"xdg_toplevel_icon_manager_v1", [0-9]*' | head -1
# 3. Eyeball: Alt+Tab a PicTrain window on the desktop.
```

If step 1 prints a `set_app_id("com.pictrain.viewer")` (or an icon request),
the limitation is gone: re-add the identity mechanism and close this entry.

**Tracking**: Tuff PIC-2: https://whity.mooo.com:8787/dev/pictrain/tasks/2
(Wayland app-switcher icon — revisit per the conditions above).

**Evidence / links**: KWin `XdgToplevelWindow`
(`handleAppIdChanged`, `updateIcon`); wayland-protocols
`xdg-toplevel-icon-management`; RUSTSEC-2024-0415.

---

## KI-2 — zbus D-Bus connection-cutting advisory tolerated until opener adopts zbus 6 (OPEN, PIC-1)

**Affected**: Linux only — zbus is `cfg(target_os = "linux")` and the advisory
lives in the shipped Linux binary. Stack: zbus 5.19.0 (Cargo.lock), pulled in
two ways: as a direct dep (`zbus = "5"` in src-tauri/Cargo.toml, used by
`power.rs` for sleep/screensaver inhibition) and by tauri-plugin-opener 2.7.3
(the latest opener release).

**Symptom**: none in normal operation. If triggered: a D-Bus message carrying
an unknown header field cuts our zbus connection off → sleep/screensaver
inhibition fails → the slideshow may sleep or lock mid-show. Availability
only — no RCE, no data exposure. RUSTSEC-2026-0724, medium (CVSS 5.5),
published 2026-12-26.

**Mechanism**: zbus <6.9.0 mishandles D-Bus messages with unknown header
fields and drops the connection; fixed in zbus ≥6.9.0 (the cargo audit
solution line). The lockfile carries 5.19.0 → flagged.

**Why not fixable now** (all verified 2026-12-27):

- The fix is a **major migration** (zbus 5 → 6: connection + zvariant API
  changes in `power.rs`), not a version bump.
- **Full clearance is blocked upstream**: tauri-plugin-opener 2.7.3 — the
  latest release (cargo outdated, 2026-12-27) — still depends on zbus 5, so
  the vulnerable copy stays in the lockfile no matter what we change on our
  side; cargo audit keeps flagging the tree until opener ships on zbus ≥6.9.
- zbus is also our direct dep, so a **partial** migration (our copy only) is
  technically possible — deliberately rejected (maintainer, 2026-12-27):
  disproportionate for a medium, availability-only, Linux-only finding. The
  same-day decision on the 7 npm Dependabot alerts (dismissed, dev-only) set
  the policy this follows: never force parent/major updates ourselves; track
  upstream and revisit on a trigger.
- cargo-audit 0.23 has no config-file ignore (its help lists only the CLI
  `--ignore` flag; the binary contains no `audit.toml` reference; a
  repo-root `audit.toml` was tested and ignored). `npm run deps:check`
  therefore keeps reporting this loudly — deliberate (project policy:
  findings are report material, never auto-suppressed). This entry is the standing answer.

**Revisit conditions** (any one reopens the question):

- tauri-plugin-opener (or tauri) ships a release using zbus ≥6.9 → then, as
  an instructed `chore(deps)`: bump our direct `zbus` to 6, migrate
  `power.rs`, re-validate sleep inhibition on Linux, drop the zbus 5 copy,
  and close this entry;
- a newer/superseding zbus advisory lands — re-triage from zero;
- any release dependency review (docs/release.md) — re-confirm the
  tolerance still holds.

**Re-check recipe**:

```bash
# 1. Who pulls zbus in, at which versions?
cargo tree -i zbus --manifest-path src-tauri/Cargo.toml
# 2. Is the advisory still flagged against the committed lockfile?
cargo audit --file src-tauri/Cargo.lock 2>&1 \
  | grep -A6 "RUSTSEC-2026-0724" || echo "not flagged anymore"
# 3. Has a new opener/tauri release appeared that could carry zbus 6?
cargo info tauri-plugin-opener | grep -m1 "^version"
# Note: `cargo update --dry-run` will NEVER show zbus 6 — it is a major,
# outside the "5" range; the move must come via an opener/tauri release
# and/or an instructed bump of our direct dep.
```

**Tracking**: Tuff PIC-1: https://whity.mooo.com:8787/dev/pictrain/tasks/1
(zbus 6 migration — the instructed work starts when the revisit conditions
above fire).

**Evidence / links**: RUSTSEC-2026-0724
(https://rustsec.org/advisories/RUSTSEC-2026-0724); deps:check §6 output
2026-12-27; `cargo tree -i zbus` (direct dep + tauri-plugin-opener 2.7.3);
same-day Option-A dismissal of Dependabot alerts #1–3, #7, #9, #12, #13
(npm, dev-only E2E/test toolchain) — policy: track upstream, never force
majors.

---

## Entry template

```markdown
## KI-<n> — <short title> (STATUS, <tickets>)

**Affected**: <OS/DE + stack versions, or "not X">.

**Symptom**: <what the user sees/gets, precisely>.

**Mechanism**: <how the platform/stack behaves, with source/command links>.

**Why not fixable now**: <evidence-backed reasons; what was tried and rejected>.

**Revisit conditions**: <dependency/compositor/toolkit changes that reopen it>.

**Re-check recipe**: <copy-pasteable commands + expected output>.

**Evidence / links**: <tickets, PRs, upstream issues, RUSTSEC ids>.
```
