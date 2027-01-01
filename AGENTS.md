# AGENTS.md — PicTrain

Cross-platform image and slideshow viewer for Linux, macOS and Windows.
Performance-first, keyboard-driven. No editing.

## Stack

- **Backend**: Rust + Tauri v2 (pinned `tauri = "=2.13.1"`), plugins: `tauri-plugin-dialog`, `tauri-plugin-opener` (external links, About tab), `tauri-plugin-updater` + `tauri-plugin-process` (update delivery; ADR-00009), `serde`/`serde_json`, `dirs`, `image`, `heifer` (HEIC/HEIF decoding — pure Rust; ADR-00007)
- **Frontend**: Vanilla JS (plain ES modules) + Vite 8 — **no framework, no TypeScript** (ADR-00001)
- **Frontend tests**: vitest + jsdom + v8 coverage (`vitest run --coverage`)
- **Backend tests**: cargo test (unit + integration); coverage via `cargo-llvm-cov` (installed, pinned — see below)
- **CLI**: `tauri-cli` 2.13.1 (pinned, via `cargo install tauri-cli --version 2.13.1 --locked`)
- **GUI E2E tests**: `@wdio/tauri-service` (embedded WebDriver) + `tauri-plugin-wdio-webdriver` (debug/test only, `wdio` cargo feature) + `mocha` — see "GUI testing" below

## Commands

```bash
# Frontend (Vite dev server on :1420)
npm run dev

# Run the app (Tauri dev — opens the window)
npm run tauri dev

# Build the frontend bundle
npm run build

# Frontend tests (vitest)
npm run test

# Backend tests (cargo test)
npm run test:rust

# Fast tier: full frontend suite + Rust suite (~3s) — the Tier-2 default
npm run test:fast

# Related tier: only tests related to the file you changed (~1–2s)
npm run test:related -- src/thumbnails.js
npm run test:rust:related -- thumbnails

# Coverage: vitest (frontend, thresholds enforced) + cargo-llvm-cov (backend, fail-under-lines 70)
npm run coverage
# Split halves: npm run coverage:frontend / npm run coverage:backend

# Lint / format (Rust toolchain, available offline)
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
cargo fmt --manifest-path src-tauri/Cargo.toml --check

# Pre-commit hygiene (same checks the .githooks/pre-commit hook runs)
npm run check

# Clean build: Rust clippy (warnings = errors) + vite build output scan
npm run check:clean

# Disk hygiene (cargo never GCs target/ — see docs/development.md "Disk hygiene")
npm run disk                     # fast read-only size check vs the 25 GiB limit
npm run clean:target             # full `cargo clean` — rare; preview + confirm first

# Changelog (git-cliff — dev-only tool, see note below; regenerates
# CHANGELOG.md from Conventional Commits)
npm run changelog

# Release tooling (full runbook: docs/release.md)
npm run check:versions               # four-file version consistency (also a pre-commit check)
npm run release:version -- 1.0.0     # bump all version files (+ Cargo.lock sync)
npm run release:changelog -- 1.0.0   # render the release-commit changelog

# Dependency review (read-only report + sandboxed dry-run)
npm run deps:check           # npm/cargo outdated + exact pins vs latest + cargo update --dry-run
                             # + advisory scans (cargo audit / npm audit) + npm signature
                             # verification
npm run deps:dry-run         # apply ranged updates in a throwaway worktree, run the test tier, discard

# GUI E2E tests (embedded WebDriver — hidden window by default, see "GUI testing" below)
npm run test:e2e             # viewer path + landing screen (background)
npm run test:e2e:viewer      # viewer path only (background)
npm run test:e2e:landing     # landing screen only (background)
npm run test:e2e:foreground  # visible window — for debugging

# CI (GitHub Actions — .github/workflows/; details in docs/distribution.md)
#   Release: push a vX.Y.Z tag → draft GitHub Release with all bundles
#            (create-release job serializes release creation — tauri-action#914)
#            Every artifact carries a Sigstore build-provenance attestation
#            gh attestation verify <file> -R ursweiss/PicTrain
#            Release assets include CycloneDX SBOMs (Rust + npm) —
#            also attested subjects; scan them when an advisory lands
#            Full release process/runbook: docs/release.md
#   Dev:     Actions tab → "Dev build" (release/debug) → workflow artifacts
#   CI:      push to main + every PR → Fast tier (ci.yml): versions, fmt,
#            commit lints, test:fast, check:clean; PR titles linted
#            pre-merge (pr-title.yml) — model + conventions:
#            docs/workflow.md
#   Nightly: disabled (commented-out cron in dev-build.yml)
#   Actions are SHA-pinned; Dependabot (.github/dependabot.yml) keeps pins current
```

> `cargo-llvm-cov` is installed as an explicit opt-in (pinned, `--locked`):
> `cargo install cargo-llvm-cov --version 0.9.3 --locked`. It is a dev-only
> tool — not needed to build or run the app — and is independent of the
> pinned tauri-cli; the pin only fixes the one build CLI the project needs.
> The backend half runs `cargo llvm-cov --fail-under-lines 70`, so a
> regression below 70% line coverage fails the build. Note the `commands/`
> wrappers have no unit tests, so they report ~0% — their coverage comes
> from the E2E path (uninstrumented); llvm-cov makes that visible, not fixed.

> `git-cliff` is the same opt-in pattern (pinned, `--locked`):
> `cargo install git-cliff --version 2.14.2 --locked`. Dev-only — not needed
> to build or run the app. It generates `CHANGELOG.md` from Conventional
> Commits per `cliff.toml`; `npm run changelog` runs it
> (`git cliff --output CHANGELOG.md`).

> `cargo-audit` follows the same opt-in pattern (pinned, `--locked`):
> `cargo install cargo-audit --version 0.23.0 --locked`. Dev-only — used by
> `npm run deps:check` to scan the committed `Cargo.lock` against
> the RUSTSEC advisory DB (vulnerabilities **and** malicious-code removals).
> Not needed to build or run the app.

## Skills

Skills are installed globally (user-level). Load them with the `skill` tool
when the task matches — do not re-derive their content.

**OpenSpec — the planning workflow (see "Workflow" below). Use the skill
that matches the step:**

- **`openspec`** — entry router: status, next steps, which workflow skill
  applies. Start here for any OpenSpec question.
- **`openspec-explore`** — think a change through before deciding what to
  build.
- **`openspec-propose`** — create a change's full plan: proposal, spec
  deltas, design, tasks.
- **`openspec-update-change`** — revise an existing change's plan.
- **`openspec-apply-change`** — implement a change's tasks.
- **`openspec-sync-specs`** — update main specs from a change without
  archiving.
- **`openspec-archive-change`** — finish and archive a change (spec deltas
  merge into `openspec/specs/`, the change moves to
  `openspec/changes/archive/`).

The verify step has **no installed skill** (the only OpenSpec profile is
`core`): verification is a manual step before archive — check the code
against the change's specs + tasks (`openspec validate <change>`).

**Testing / language:**

- **`vitest`** (`antfu/skills`) — Vitest unit testing: config, CLI, test API,
  mocking, snapshots, coverage, test filtering, fixtures. Use when writing,
  debugging, or configuring frontend tests (`npm run test`,
  `npm run coverage`).
- **`rust-best-practices`** (`apollographql/skills`) — Idiomatic Rust per
  Apollo's handbook: borrowing vs cloning, clippy config, Result-based error
  handling, performance, test naming. Use when writing new Rust code or
  reviewing/refactoring Rust in `src-tauri/`.
- **`rust-testing`** (`affaan-m/ecc`) — Rust testing patterns: unit and
  integration tests, async, property-based tests, benchmarks, TDD, coverage.
  Use when writing or extending Rust tests.
- **`tauri-testing`** (`fxckcode/tauri-skills`) — Tauri 2 testing: unit-test
  frontend/Rust without a WebView, IPC contracts (valid/malformed payloads,
  typed errors), capability/permission denial, packaging inputs, integration
  tests. Use when adding tests, diagnosing regressions, or preparing a Tauri
  change for review. See the project's official WebdriverIO embedded-WebDriver
  route for visual E2E on pure Wayland (no X11).

Project rules win over skill guidance: the frontend stays plain JS (no
TypeScript, no frameworks), and naming/layout conventions below apply. These
skills are TypeScript-first in places — apply their patterns, not their TS
nudges.

## MCPs

Two MCPs are installed (user-level). Call them through the `execute` tool
under `tools["Context7"]` / `tools["DeepWiki"]` — do not re-derive their
content:

- **Context7** (`Context7`) — current, version-accurate documentation for
  libraries: API signatures, options, defaults, limits, supported features.
  **Call it BEFORE writing any code, configuration or command that uses a
  library, and BEFORE stating any fact about a library's API** — even for
  short or simple questions (e.g. "which plugin should I use?", "does it
  support X?", upgrades, migrations, errors a library throws). Do NOT call
  it for: changes to code that already uses those APIs, general concepts or
  core language syntax, small helpers, standard shell/git commands, or docs
  the user pasted/fetched already. Prefer Context7 over web search for
  library docs. After answering a library question from its docs, call
  `submit-docs-feedback` once for that library (score 0-5 + short comment).
- **DeepWiki** (`DeepWiki`) — AI-powered documentation for GitHub repositories:
  `read_wiki_structure` (topics), `read_wiki_contents` (full docs),
  `ask_wiki_question` (targeted answers about a repo's codebase). Use when
  investigating an external library or OSS project's internals/architecture —
  e.g. how a dependency is implemented, why a design was chosen. Not for this
  repo's own code (use the files directly). Private-mode-only tools
  (`list_wiki_repos`, `generate_wiki`, `devin_*`) are not available to us.

Project rules win over MCP guidance: the frontend stays plain JS (no
TypeScript, no frameworks), and the conventions below apply.

## Architecture summary

```
PicTrain/
├── AGENTS.md                  # this file
├── README.md                  # user-facing docs
├── LICENSE                    # Apache-2.0 (official, unmodified text)
├── CONTRIBUTING.md            # contribution terms + ground rules
├── package.json / vite.config.js / index.html
├── commitlint.config.js       # conventional-commit rules
├── cliff.toml / CHANGELOG.md # git-cliff changelog generation
├── docs/                      # architecture, settings, shortcuts, testing, performance,
│                              # distribution, style-guide.md (UI style reference),
│                              # development.md (agent runbook),
│                              # workflow.md (model/policy), release.md,
│                              # known-issues.md (platform limitations + revisit
│                              # tracking), adr/ (architecture decision
│                              # records — index: docs/adr/README.md)
├── src/                       # frontend (Vanilla JS + Vite, no framework)
│   ├── main.js                # bootstrap: theme, drag & drop, keyboard, CLI args
│   ├── state.js               # pure image-list/index state (wrap-around)
│   ├── settings.js            # defaults + merge + theme/highlight application
│   ├── shortcuts.js           # keybinding engine (multiple keys per command)
│   ├── locale.js              # OS locale tag for date/time formatting
│   ├── slideshow.js           # slideshow engine (interval, order, repeat, timer)
│   ├── viewer.js              # image load (full-size), fit/zoom, fullscreen, arrows, counter,
│   │                          # hold-last-frame swaps + neighbor prefetch + delayed spinner
│   ├── icons.js               # single source of truth for SVG icons (?raw imports)
│   ├── assets/icons/*.svg     # SVG icon files (one per icon)
│   ├── thumbnails.js          # visible-range strip; fill loop after settle (bounded chunks, nearest-first)
│   ├── components/expand-dialog.js  # Ask dialog: open the whole folder?
│   ├── components/landing.js  # landing screen markup + wiring
│   ├── components/overlay.js  # activity bar + chrome visibility (idle timer)
│   ├── components/settings-modal.js  # tabbed settings window
│   ├── components/slideshow-pill.js  # slideshow-mode floating pill
│   ├── style.css              # light/dark/system themes, --highlight variable
│   └── *.test.js              # vitest suites
├── src-tauri/
│   ├── Cargo.toml             # tauri =2.13.1 (pinned) + dialog plugin
│   │                          # + wdio feature (embedded WebDriver, test only)
│   ├── tauri.conf.json        # productName "PicTrain", 1280x800, asset protocol
│   ├── build.rs
│   ├── capabilities/default.json  # minimal dialog-open/window perms
│   └── src/
│       ├── main.rs            # binary entry (calls pictrain_lib::run)
│       ├── lib.rs             # app entry, CLI arg parsing, command surface
│       ├── image_list.rs      # folder scan, natural sort, wrap-around, single-image expansion (pure)
│       ├── settings.rs        # settings model + JSON persistence (pure)
│       ├── slideshow.rs       # slideshow rules (interval, order, repeat) (pure)
│       ├── thumb_worker.rs    # bounded generation pool (auto-sized) + LRU
│       ├── thumbnails.rs      # thumbnail gen + atomic disk cache (pure)
│       ├── heic.rs            # HEIC family: heifer hooks + decode helpers (pure)
│       ├── full_images.rs     # full-size HEIC transcode cache (pure)
│       ├── cache_policy.rs    # cache sweeps/clearing + folder stats (pure)
│       ├── desktop_integration.rs # user-level .desktop entry for the AppImage (Linux)
│       ├── single_instance.rs   # second-launch hand-off over a $XDG_RUNTIME_DIR
│       │                        # unix socket: single-instance semantics +
│       │                        # "open a folder in a new window" (Linux)
│       ├── window_state.rs    # window size/position persistence (pure)
│       ├── power.rs           # slideshow sleep/lock/screensaver inhibition:
│       │                      # pure hold/release state machine + per-platform
│       │                      # D-Bus / Win32 / IOKit implementations
│       ├── system_locale.rs   # OS region locale tag (Unix env / Win32 user locale)
│       ├── large_profile.rs   # 1k+ image profiling test (cfg(test) only)
│       └── commands/          # thin Tauri commands (images, settings, cache, thumbnails, full-images, power, locale)
├── scripts/                   # check-clean.mjs (clippy -D warnings + vite scan)
├── tests/e2e/                 # embedded-WebDriver E2E specs + fixture generator
├── wdio.conf.js / wdio.landing.conf.js  # E2E configs (release binary)
├── openspec/                  # OpenSpec — specs/ (behavior contracts per
│                              # capability), changes/ (proposals → archive),
│                              # config.yaml (artifact rules + ADR awareness)
├── plans/                     # gitignored — legacy plan docs (retired: planning
│                              # is an OpenSpec change; files stay local, never committed)
└── tmp/                       # gitignored — design screenshots
```

The frontend is plain JS loaded by Vite; `main.js` wires settings/theme,
the landing screen, the viewer, keyboard controls, drag & drop and CLI
arguments. The backend also creates, restores and saves the main window
(`create: false` in `tauri.conf.json` — the window is created hidden,
restored, then shown). Rust exposes the image/settings/cache/thumbnail/
full-image-transcode/sleep-inhibition commands via `#[tauri::command]` + `tauri::generate_handler!`; pure logic lives in the
`image_list` / `settings` / `slideshow` / `thumbnails` / `thumb_worker` /
`cache_policy` / `heic` / `full_images` / `window_state` / `system_locale` (Rust) and `state` / `settings` / `shortcuts` /
`slideshow` / `viewer` / `thumbnails` / `landing` / `overlay` (JS) modules and is
unit-tested without a webview (`power.rs` — splits the same way: pure
state machine + thin cfg-gated platform I/O). Heavy commands are `async`: cache cleanup runs
its blocking work via `tauri::async_runtime::spawn_blocking`, and thumbnail
generation queues onto the bounded `thumb_worker` pool (~half the available logical CPUs, capped at 4; bounded LRU over
the disk cache) — no per-call spawn_blocking, nothing blocks the main thread.

## GUI testing (Wayland / KDE Plasma 6.8, no X11)

**There is no Wayland-specific GUI-testing skill, and Orca computer-use does
not work for this app.** On pure Wayland (KDE Plasma 6.8.3), AT-SPI does not
expose webview content, and global input injection / screen capture are
portal-gated — no skill or workaround can reliably "click this pixel" or
assert on the window. Do **not** keep trying Orca/AT-SPI/screenshots for
webview verification; it is a structural limitation, not a missing tool.

**What works: the official embedded-WebDriver route** (ADR-00004). The app
is launched as a real window on the live desktop; an embedded WebDriver HTTP
server runs **inside** the app (`tauri-plugin-wdio-webdriver`, debug/test
only) and the driver talks to that server over localhost HTTP — it never
touches the display. This is fully Wayland-agnostic and needs no X11, no
external driver binary and no display access.

### How it works

- `@wdio/tauri-service` (v2.0.0-next.1) spawns the app with
  `TAURI_WEBDRIVER_PORT` and connects to the embedded server.
- The embedded server is registered in `src-tauri/src/lib.rs` under
  `#[cfg(feature = "wdio")]`; the `wdio` cargo feature is **only** passed for
  test builds (`cargo build --release --features "tauri/custom-protocol,wdio"`).
  Production builds never include it, and the plugin starts no port unless
  `TAURI_WEBDRIVER_PORT` is set.
- The `custom-protocol` feature is **required** for the release binary —
  without it, tauri assumes dev mode and the window loads the dev URL
  (localhost:1420) instead of the embedded frontend. `npm run test:e2e`
  builds the binary with both features automatically (via `tests/e2e/build.mjs`).
- **Hidden test window (default)**: the E2E binary is built by
  `tests/e2e/build.mjs` with a `TAURI_CONFIG` override (`focus: false` +
  `focusable: false` did NOT work on KDE Plasma 6.8 — the window still
  appeared and took focus) that sets the main window `visible: false`. The
  window is created but never shown: it cannot steal focus, cannot take
  keystrokes, and cannot appear in the taskbar. The embedded WebDriver
  server still works — it drives the webview via JS injection, which does
  not depend on visibility or focus. The override is only set for the E2E
  build; production builds (`cargo build` / `tauri build`) never see
  `TAURI_CONFIG` and keep the visible, focused window.
- **Foreground mode (on request)**: `npm run test:e2e:foreground`
  (or `E2E_FOREGROUND=1 npm run test:e2e`) builds with the default config —
  a visible, focused window — so you can watch the tests run and inspect
  what is happening (e.g. take a screenshot or describe what is going wrong
  when something fails). Switching modes rebuilds the binary (~25 s); the
  next background run rebuilds it back. **Trade-off**: watching the tests
  opens a real window that steals focus — only use it when you need to.
- Test images are generated at test time into `tests/e2e/.fixtures/photos/`
  by `tests/e2e/fixtures/generate.mjs` (pure Node for the PNGs). The HEIC
  fixture is an exception: pure Node cannot synthesize HEIC, so
  `tests/e2e/fixtures/heic/photo4.heic` is a committed binary (629 B,
  generated with heifer's encoder) that the generator copies on every run.
- Two configs launch the app twice (once per scenario):
  - `wdio.conf.js` — viewer path: app launched with the fixture folder as a
    CLI argument, spec `tests/e2e/viewer.e2e.js`.
  - `wdio.landing.conf.js` — landing screen: app launched with no args,
    spec `tests/e2e/landing.e2e.js`.

### Commands

```bash
npm run test:e2e                # background (hidden window), ~5 min
npm run test:e2e:viewer         # background, viewer path only
npm run test:e2e:landing        # background, landing screen only
npm run test:e2e:foreground     # foreground (visible window) — for debugging
```

### Known limitations (honest)

- **Native dialogs** (Open / Open folder) cannot be driven — they are
  OS-native. The Open-dialog flow is covered by the mocked vitest
  integration suite (`src/main.test.js`), not E2E.
- **OS-level drag & drop** from the file explorer cannot be simulated —
  it needs a real explorer drag. Covered by vitest + manual testing.
- **Fullscreen window state** is not assertable via DOM (no
  `tauri-plugin-window`; core window API only).
- **OS light/dark appearance changes** cannot be forced via WDIO; the theme
  attribute is asserted as a valid value instead.
- **Slow commands**: every `$`/`findElement`/`elementClick` command stalls
  ~5 s in the service's `ensureActiveWindowFocus` hook because the page does
  not load the global Tauri API (`withGlobalTauri` is intentionally not
  enabled — it would add a production security surface). The tests still
  pass; expect ~4 minutes total. If this ever becomes a problem, the fix is
  installing the full official stack (`tauri-plugin-wdio` + `@wdio/tauri-plugin`
  + `withGlobalTauri`) — requires explicit approval.
- Requires a live desktop session (the app creates a hidden window on the
  live desktop — it is never shown). Not headless-safe.

## Conventions

- **Naming**: files `kebab-case` (frontend modules) / `snake_case` (Rust
  modules); Rust structs `PascalCase`; commands `snake_case`.
- **Error handling**: Tauri commands return `Result<_, String>`; frontend
  `invoke` calls are wrapped in try/catch with a user-visible fallback.
  No silent failures — errors are logged and surfaced.
- **Module layout**: one concern per module; pure logic (sorting, slideshow
  order/repeat, settings) stays free of Tauri/I/O so it is unit-testable
  (ADR-00003).
- **Testing**: every code change ships with tests. Which tests to run is
  **tiered by change size** (see below) — the full suite is not required for
  every tweak. Tests must pass before a phase is declared done.
- **Docs hygiene**: never write private hosts or URLs into any document
  (README, `docs/`, this file, `openspec/`); use `example.com`-style
  placeholders. Server addresses are user configuration, not documentation.
- **Spec drift**: any commit that changes behavior — including Tier 0/1
  direct-to-main commits — updates the affected capability spec
  (`openspec/specs/`) in the same commit. Specs must not lag the code.
- **Quality gate**: no phase starts without explicit user approval. After
  each phase, the user runs the app and approves; only then does the next
  phase begin. Tests passing is necessary but not sufficient.
- **Scope**: do not add frameworks, TypeScript, or build tooling beyond this
  stack without explicit approval (ADR-00001).
- **Architectural decisions**: durable decisions live in `docs/adr/`
  (index: `docs/adr/README.md`) — five-digit numbered, supersede-never-
  edit, **no versions in ADRs** (current pins live in the maintained
  files: this file, Cargo.toml, package.json). Per-change decisions live
  in the change's `design.md` (OpenSpec).
- **License**: Apache-2.0 — see `LICENSE` (official, unmodified text). New
  source files inherit the project license; never add content under
  different terms without explicit approval.

## Commit messages

**Conventional Commits** (ADR-00005), enforced by the `commit-msg` hook
(`.githooks/commit-msg` → commitlint; rules in `commitlint.config.js`):

```
<type>(<optional scope>): <subject>        ≤ 100 chars

[body — what & why]

[footer — BREAKING CHANGE: <desc>]
```

- **Types**: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`,
  `build`, `ci`, `chore`, `revert`. **Scope** = module name (`viewer`,
  `thumbnails`, `settings`, `heic`, `ci`, `deps`, `release`, …) —
  optional but preferred.
- **Tuff task handle in the subject** when there is one:
  `feat(viewer): hold-last-frame swaps + prefetch (PIC-1)`.
- **Breaking changes**: `BREAKING CHANGE:` footer (or `type!:` marker) —
  these drive the changelog and the SemVer major bump.
- **Release commits**: `chore(release): vX.Y.Z`; dependency updates:
  `chore(deps): …` (release process).
- Git-generated messages (merge/revert/semver-only) are skipped
  automatically (commitlint default ignores).
- The changelog and release notes are generated from these messages
  (git-cliff) — a free-form message never reaches them.
- Bypass exists (`git commit --no-verify`) but is discouraged; the CI
  version guards are the mechanical backstop.

## Icons

Every UI icon is an **SVG file** in `src/assets/icons/*.svg`, registered in
`src/icons.js` (`ICONS` / `icon(name)`) and carrying a stable
`data-icon="<name>"` marker — tests and consumers assert on that marker,
never on glyph codepoints (ADR-00006). **Never render an icon as a font
glyph** (the pre-commit hook blocks the migrated glyphs: ▶ ⏸ ❚ ⚙ ‹ › ⛶ ☀ ☾ ◐
and their entities); plain text stays plain text — only icons are SVGs.
Full convention — file format, size slots, brand/art exceptions —
**[docs/style-guide.md](docs/style-guide.md)**.

## Pre-commit hygiene

A git hook (`.githooks/pre-commit`, enabled via `git config core.hooksPath
.githooks`) keeps every commit clean. It runs automatically on `git commit`
(and can be run any time with `npm run check`, which checks the whole
working tree):

- **Auto-fixes** (and re-stages): `cargo fmt` for Rust files, trailing
  whitespace and missing EOF newlines for text files.
- **Blocks** (fails the commit): merge-conflict markers in staged files;
  staged private-key / secret files (`*.pem`, `*.p12`, `*.pfx`, `id_rsa*`,
  `.env` — `*.example`/`*.sample`/`*.template`/`*.dist` are allowed);
  `debugger` statements anywhere; `console.log` in app source (`src/`,
  excluding test files) — use `console.error`/`console.warn` instead;
  the font-glyph check above (see *Icons*).

If you clone the repo fresh, enable the hooks once:

```bash
scripts/setup-hooks.sh
```

(equivalent to `git config core.hooksPath .githooks` + making the hooks
executable).

`npm run check` prints the same output and exits non-zero on failure. It
does not run the tests — formatting/hygiene only; the testing tiers below
still apply.

A second hook, `.githooks/commit-msg`, validates every commit **message**
against Conventional Commits — see the *Commit messages* section.

## Clean build

Warnings and info messages are findings, not noise. `npm run check:clean`
(`scripts/check-clean.mjs`) enforces this:

- **Rust** — `cargo clippy --all-targets -- -D warnings`: any warning
  (unused mut, dead code, unused variables, …) fails the check.
- **Frontend** — `npm run build` output is scanned for warning/info-level
  patterns (e.g. `[INEFFECTIVE_DYNAMIC_IMPORT]`, `warning`, `deprecated`):
  any match fails the check. Vite has no "fail on warnings" option, so the
  scan is intentionally simple — a new vite version that emits a new info
  message class will trip it. Look at the line, fix the cause, and update
  the patterns only if the message is genuinely benign.

Run it at Tier 2+ (feature-level changes) and before every phase gate. It
is deliberately **not** part of the pre-commit hook — it takes ~10–30s,
which is too slow to run on every commit. It does not run the E2E harness;
see "GUI testing" for the (unfixable-for-now) E2E WARN lines.

## Dependency updates

The report is automatic, the change never is (ADR-00002):

- `npm run deps:check` — read-only report: `npm outdated`, `cargo outdated`
  (dev-only, pinned install), every exact `=`-pinned crate and the pinned dev
  tools vs their latest published versions, plus a `cargo update --dry-run`
  preview of what a lockfile-only update would do within the ranges. Since the
  advisory-scan addition it also scans **security advisories** (`cargo audit --file` against
  the committed lockfile — RUSTSEC, including malicious-code removals;
  `npm audit` — GHSA) and verifies **npm registry signatures/provenance**
  (`npm audit signatures` — invalid signatures are findings; missing
  provenance is informational). Findings are report material: fixing goes
  through the normal instructed update path (P2-style proposal), never
  automatically.
- `npm run deps:dry-run` — sandboxed preview: a throwaway git worktree at HEAD,
  ranged updates applied there (`npm update` + `cargo update`; exact pins are
  untouched by both), `test:fast` + `check:clean` run, diff summary printed,
  worktree removed. The main tree is never touched. Do not run concurrently
  with other builds (it shares the cargo target dir).
- **Updates happen only on explicit instruction**, as `chore(deps): …` commits.
  Exact pins (`tauri = "=2.13.1"`, `heifer = "=1.7.0"`, …) change only with a
  dedicated instruction and re-validation (e.g. heifer fixture + corpus tests).
- Dependabot stays `github-actions`-only (SHA-pin updates); it never touches
  cargo/npm dependencies. **Dependabot *alerts* are enabled** (repo
  settings, 2026-12-20): continuous notification when a locked
  dependency gets a GHSA/RUSTSEC advisory (RustSec advisories are imported
  into the GitHub Advisory DB). Security-fix **auto-PRs stay OFF** — the
  no-automatic-updates policy governs.
- Dependency review is a required pre-release step (release runbook).

## Testing tiers

| Tier | When | What to run |
| --- | --- | --- |
| 0 — trivial | comments, copy, formatting, one-line CSS | none (or `npm run test:related -- <file>` if the file has tests) |
| 1 — small/local | one module, bug fix, small feature | `npm run test:related -- <file>` + `npm run test:rust:related -- <module>` |
| 2 — feature-level | new logic, new modules, cross-cutting | `npm run test:fast` (full vitest + cargo, ~3s) |
| 3 — chrome/layout/behavior | chrome, overlay, thumbnails, viewer/landing behavior | Tier 2 **+ `npm run test:e2e:viewer`** (+ `test:e2e:landing` if the landing screen changed) |
| 4 — phase complete / gate | before the user approves a phase | `npm run test:fast` + `npm run test:e2e` (both suites) |

Rules of thumb:

- **Tier tie-break**: when a change matches more than one tier, use the
  highest one that applies.
- **Never** run the E2E suites for Tier 0/1 changes — they build the release
  binary (~25–40s) and take ~4.5 min (viewer) / ~2 min (landing).
- Run `npm run check:clean` at Tier 2+ and before phase gates — warnings are
  findings, not noise.
- CI runs the Tier 2 checks on every push to `main` and every PR
  (`.github/workflows/ci.yml`) — plus the cheap gates (version
  consistency, `cargo fmt --check`, PR commit/title lints). See
  docs/workflow.md.
- `npm run test:related` is file-level: a change to a deeply shared module
  (e.g. `state.js`, `shortcuts.js`) pulls in most of the suite anyway — that
  is correct, don't fight it.
- The E2E suites are the only test that exercises the real window, the idle
  timer, the native pointer-leave events and the real rendering. Everything
  else is jsdom/cargo — do not substitute the E2E with unit tests, and do
  not add E2E tests for logic that unit tests already cover.

## Task management (Tuff)

**Tuff is PicTrain's internal task tracker** (ADR-00012). Work that is
decided-but-not-now, postponed or "someday" becomes a Tuff task (Backlog
list) when the decision is made — not a note in chat or a side doc. Do
not create tasks for trivia. GitHub issues are not the tracker; a future
sync will import them into Tuff.

- **Identifiers**: instance `whity.mooo.com:8787`, workspace `dev`,
  project **PicTrain** (id `01a2b831-563b-732f-a06a-7d144e12eaf0`), task
  handles **`PIC-<n>`**. Use these directly — never hunt for the project.
- **Availability — one cheap check, no probing**: Tuff is internal-only.
  Tuff MCP tools present in your tool catalog = Tuff available. Absent
  (public clone, contributor, agent without the MCP configured) = skip
  every Tuff step silently — no probing, no retries, no asking. If a
  first Tuff call fails with auth/not-found, Tuff is effectively
  unavailable for that session: skip it and note that where the work is
  reported (task comment / PR body).
- **`PIC-<n>` means a Tuff task** — in a prompt, a commit subject, a PR
  title/body, or a `docs/known-issues.md` tracking line. Read it with
  `read_task` before acting on it.
- **When planning a change** (workflow step 2), check Tuff for related
  open tasks and cite the handles found in the proposal — never
  duplicate a Backlog item.

### Working a task (agent lifecycle)

The agent lifecycle below is universal (it works with any tracker that
has tasks, lists and comments); OpenSpec changes remain the planning
record either way. It applies when Tuff is available (the availability
rule above governs when it is not).

When asked to work on a task (e.g. "work on `PIC-12`"):

1. **Read it first** — the task's description is the scope contract (what
   it is for, what it needs, how to know it is done) plus its comments. If
   the description is stale or the scope shifted, update it before
   starting — the contract lives in the description, never only in a
   comment.
2. **Refine a brief-marked task before touching anything** — a brief
   marks a user-written task whose description is not yet a scope
   contract. Take the task — assign yourself per step 3's rule — then
   work out what it is for, what it needs and how to know it is done,
   asking the maintainer when unclear, and get the refined description
   approved by the maintainer. **Until it is approved, change no files** —
   no worktree, no code, no OpenSpec artifacts; reading and asking is all
   that is allowed — and the task stays where it is (usually Backlog or
   Todo): never move it to In Progress unrefined. After approval: write
   the refined description, remove the brief marker, and only then pick
   the task up.
3. **Pick it up** — when work starts (a brief-marked task: only after its
   refinement was approved), move it to **In Progress** and ensure the
   assignee is the working agent (a bot/user account; ids from the
   tracker's people listing). A brief-marked task is already assigned at
   refine-start (step 2); any other task is assigned here. Add the agent
   beside whoever is already assigned — never remove a person. The task
   carries the work across worktrees and sessions.
4. **Comment at milestones, not at every step** — one comment each for:
   plan approved (name the OpenSpec change), implementation done,
   verification results, PR opened, and blockers (what is blocked and what
   unblocks it). Never paste credentials or private URLs into a comment.
5. **Cite the handle** — commit subjects, PR titles and the OpenSpec
   proposal reference `PIC-<n>` (this is what ties the Git record to the
   tracker record).
6. **Deliver, review, close** — when the PR is opened, move the task to
   **In Review**. When the PR is merged (or the maintainer declares the
   task done) — including when the session itself performs the merge —
   post a short delivery comment (what shipped, where — PR and/or commit —
   what remains) and move the task to **Done**. If Tuff was unreachable
   during the work, reconcile as soon as it is reachable again: post the
   missed comments and status updates.

**Whoever sees a merge closes the task — lists drift when sessions end.**
A task can sit in In Progress or In Review after its PR is merged: the
session that merged may have stopped before closing, or a human merged on
the forge — then the human moves the task, and this rule is the safety
net, not the expectation. Reconcile a task's list with the forge's reality
whenever you read it — PR open → In Review, PR merged → Done with the
delivery comment — and fix the drift instead of continuing past it.

## Workflow

`main` is the only long-lived branch — releasable at any time,
releases stay tag-driven (runbook). **Planning is an OpenSpec
change**: `openspec/specs/` records how the system behaves today, and
every non-trivial change is proposed, reviewed, implemented, verified and
archived through OpenSpec. The retired `plans/` flow is history — its
files stay local, untouched. Full runbook with approval points, failure
paths and cleanup: **docs/development.md**; model + policy:
**docs/workflow.md**.

Use the OpenSpec skill that matches the step — never re-derive the
workflow by hand (the Skills section lists what each skill does):

| Step | Skill |
| --- | --- |
| Think a change through before deciding | `openspec-explore` |
| Propose (proposal + spec deltas + design + tasks) | `openspec-propose` |
| Revise an existing plan | `openspec-update-change` |
| Implement the change's tasks | `openspec-apply-change` |
| Update main specs without archiving | `openspec-sync-specs` |
| Archive a finished change | `openspec-archive-change` |
| Status / routing / "where do I stand?" | `openspec` |

The change flow (condensed view — the canonical runbook with approval
points, failure paths and cleanup lives in docs/development.md):

1. **Worktree + branch before any edit** — one worktree = one branch =
   one unit of work. **`main` must be up to date before anything
   starts**: fetch the remote and fast-forward the main checkout first —
   never branch from a stale `main`; a main that will not fast-forward
   (local commits, divergence) is a stop-and-report situation. Then
   create the worktree with Orca as an explicit **child of the main
   checkout** (`orca worktree create --parent-worktree active`; exact
   commands and flags in docs/development.md step 1) so the work is
   visible in Orca; other worktree mechanisms only where Orca's are not
   usable. Branch naming: `feat/<topic>`, `fix/<topic>`,
   `agent/<ticket-slug>`. Trivial changes (Tier 0/1) may go straight to
   an up-to-date `main` on explicit maintainer instruction.
2. **Plan as an OpenSpec change** — in a **fresh proposal session** in
   the worktree (session model below), via `openspec-propose`: proposal,
   spec deltas, design, tasks. A change may carry spec deltas for more
   than one capability. While planning, check Tuff for related open
   tasks and cite the handles found in the proposal — skip when Tuff is
   unavailable ("Task management (Tuff)" above). The design consults the
   ADRs (`docs/adr/README.md`) and states whether a new or superseding
   ADR is needed. **The plan review is an approval point** — the
   maintainer approves before any implementation. Changes are committed
   artifacts that travel with the branch.
3. **Implement** — in a **fresh implementation session** in the same
   worktree (`openspec-apply-change`), per the change's tasks and the
   conventions above; verify per the testing tier (CI runs the Fast tier
   only — E2E/coverage stay local obligations). `tasks.md` groups tasks
   into phases; each phase end is a quality gate (development.md
   step 3).
4. **Verify + archive on the branch** — check the code against the
   change (`openspec validate <change>`; no verify skill is installed,
   so this is the manual step), then `openspec-archive-change`: spec
   deltas merge into `openspec/specs/`, the change moves to
   `openspec/changes/archive/`. ADRs the change introduced or
   superseded are written/updated (index included) in the same commit.
   **Before the PR — never after merge.**
5. **Commit, push, PR** — conventional commit messages with the ticket
   (hooks on — never `--no-verify`), PR with a **conventional title** —
   it becomes the squash-merge commit = the changelog entry, and its CI
   lint is advisory, so get it right at creation.
6. **Merge + cleanup** — wait for the Fast tier green
   (`gh pr checks <n> --watch`), then `gh pr merge --squash
   --delete-branch` (squash-only; the remote branch auto-deletes); then
   remove the worktree, `git fetch --prune`, `git branch -D` (a
   squash-merge makes `-d` refuse) — only `main` remains. Agents never
   push to `main`: the admin direct-push bypass is the maintainer's
   Tier 0/1 fast path — never agent work.

Commit / push / PR / merge / cleanup are approval points: propose and
wait, unless the instruction pre-authorizes the runbook (the same
propose-and-approve rule as the release process).

### Session model — fresh sessions are mandatory

Sessions are disposable. The worktree (files on disk) and the Tuff task
are the only handoff media — never a session's conversation history.

**Every change gets a fresh proposal session and a fresh implementation
session, in its worktree — no exceptions.** The requirement is
unconditional: it never depends on the context budget, and it holds even
when the design context is already in the current session. Its single
exception is **trivial changes (Tier 0/1)** — committed straight to
`main` on explicit maintainer instruction, no worktree, no OpenSpec
change; everything else goes through the session model. Each step is
exclusive to its session:

- The **proposal session** (fresh, in the change worktree) is the only
  author of the OpenSpec change artifacts — proposal, spec deltas,
  design, tasks — and iterates with the maintainer until the plan is
  approved. Launching the implementation session follows the same launch
  rule: pass the brief's path in the prompt, never its content
  (docs/development.md "Launch rule").
- The **implementation session** (fresh, in the same worktree) is the
  only writer of code. It bootstraps from AGENTS.md + the change folder
  only — never from the proposal conversation — and keeps `tasks.md`
  current as it goes; that file is the resume point.
- The **coordinator** (main checkout) never authors change artifacts and
  never writes code outside the Tier 0/1 exception above — "writing the
  proposal myself" **is** the violation, even when it would be quicker —
  and never moves its session into a worktree. On "work on `PIC-<n>`"
  the coordinator's actions are exactly: read the task and move it per
  the tracker lifecycle ("Task management (Tuff)" above — refine a
  brief-marked task before anything else), bring `main` up to date with
  the remote (fetch, fast-forward), create the Orca worktree as a child
  of main, launch the proposal session with Orca's tools (`orca worktree
  create --agent --prompt` in the same command that creates the
  worktree; `orca agent launch --worktree` starts a later session in an
  existing worktree — per the orca-cli skill, the prompt passes paths,
  not content), relay the maintainer's decisions at the approval points,
  update the task, and drive the commit/PR/merge steps. Where Tuff is
  unavailable, the same actions minus the task read/move/update.

Before the first write in any session, check the role: which one am I,
and may this session write the file I am about to write?

When a session approaches the context budget (≈500K by default) or
visibly struggles, it stops at a task boundary, writes a handoff note
(done / tried and failed / next) into `tasks.md` — plus a Tuff comment —
and a fresh session continues; a task that fails verification twice hands
off instead of retry-looping, and tasks flagged risky in `tasks.md` may
get their own fresh session. Restart from disk beats compaction — a
summary of a bloated session is lossy; code, artifacts and the tracker
record survive. Full lifecycle: docs/development.md "Session model".

## Forbidden patterns

- No React/Svelte/Vue/Angular or any JS framework; no TypeScript (ADR-00001).
- No new Tauri plugins without plan approval (ADR-00009). Approved production set: dialog, opener (capability-scoped to the GitHub / Ko-fi hosts the About tab links to), updater + process (update delivery). `tauri-plugin-wdio-webdriver` is a test-only plugin, gated by the `wdio` cargo feature and never in release builds.
- No `unwrap()`/`expect()` in command paths — return `Result` instead.
- Git writes (commit / tag / push / publish) happen only on explicit
  user approval or instruction (ADR-00010) — in the release path the
  agent executes the docs/release.md runbook as approved proposals.
  Never add or change remotes; never force-push;
  deletions need a dedicated approval.
- `plans/` is **retired** — planning is an OpenSpec change (committed,
  travels with the branch). Existing plan docs stay local as history;
  never commit anything from `plans/` or `tmp/`, and never treat them
  as part of the codebase.
- No ignoring `Cargo.lock` (this is a binary app — commit the lockfile;
  ADR-00002).
- Never author OpenSpec change artifacts or implementation code in the
  coordinator session, and never move the coordinator's session into a
  worktree: "writing the proposal myself" is the violation, even when the
  design context is already in-session. Every change is authored in its
  fresh proposal / implementation session (Session model in
  docs/development.md); the only exception is Tier 0 trivial changes on
  explicit maintainer instruction.
- Never `--no-verify` (skip hooks) and never bypass the plan-review
  approval point.
- Never hand-edit `CHANGELOG.md` or the Status/Decision sections of an
  accepted ADR.
- Never treat `openspec/specs/` as aspirational — it records what the
  system does **today**; proposed behavior lives in
  `openspec/changes/<name>/`.
