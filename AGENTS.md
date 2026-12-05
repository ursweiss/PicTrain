# AGENTS.md — PicTrain

Cross-platform image and slideshow viewer for Linux, macOS and Windows.
Performance-first, keyboard-driven. No editing.

## Stack

- **Backend**: Rust + Tauri v2 (pinned `tauri = "=2.13.0"`), `tauri-plugin-dialog`, `tauri-plugin-fs`, `serde`/`serde_json`, `dirs`, `image`
- **Frontend**: Vanilla JS (plain ES modules) + Vite 8 — **no framework, no TypeScript**
- **Frontend tests**: vitest + jsdom + v8 coverage (`vitest run --coverage`)
- **Backend tests**: cargo test (unit + integration); coverage via `cargo-llvm-cov` (not yet installed — see below)
- **CLI**: `tauri-cli` 2.13.0 (pinned, via `cargo install tauri-cli --version 2.13.0 --locked`)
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

# Coverage: vitest (works now) + cargo-llvm-cov (requires cargo-llvm-cov installed)
npm run coverage

# Lint / format (Rust toolchain, available offline)
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets
cargo fmt --manifest-path src-tauri/Cargo.toml --check

# Pre-commit hygiene (same checks the .githooks/pre-commit hook runs)
npm run check

# GUI E2E tests (embedded WebDriver — hidden window by default, see "GUI testing" below)
npm run test:e2e             # viewer path + landing screen (background)
npm run test:e2e:viewer      # viewer path only (background)
npm run test:e2e:landing     # landing screen only (background)
npm run test:e2e:foreground  # visible window — for debugging
```

> `cargo-llvm-cov` is **not** installed (installing tools beyond the pinned
> tauri-cli is out of scope). The vitest half of `npm run coverage` works;
> the Rust half requires `cargo install cargo-llvm-cov` first.

## Skills

Four skills are installed globally (user-level, via the `skills` CLI). Load
them with the `skill` tool when the task matches — do not re-derive their
content:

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
├── package.json / vite.config.js / index.html
├── src/                       # frontend (Vanilla JS + Vite, no framework)
│   ├── main.js                # bootstrap: theme, drag & drop, keyboard, CLI args
│   ├── state.js               # pure image-list/index state (wrap-around)
│   ├── settings.js            # defaults + merge + theme/highlight application
│   ├── slideshow.js           # slideshow engine (interval, order, repeat, timer)
│   ├── viewer.js              # image load, fit/zoom, fullscreen, arrows, counter
│   ├── components/landing.js  # landing screen markup + wiring
│   ├── components/slideshow-pill.js  # slideshow-mode floating pill
│   ├── style.css              # light/dark/system themes, --highlight variable
│   └── *.test.js              # vitest suites
├── src-tauri/
│   ├── Cargo.toml             # tauri =2.13.0 (pinned) + dialog/fs plugins
│   │                          # + wdio feature (embedded WebDriver, test only)
│   ├── tauri.conf.json        # productName "PicTrain", 1280x800, asset protocol
│   ├── build.rs
│   ├── capabilities/default.json  # minimal fs-read/dialog-open/window perms
│   └── src/
│       ├── main.rs            # binary entry (calls pictrain_lib::run)
│       ├── lib.rs             # app entry, CLI arg parsing, command surface
│       ├── image_list.rs      # folder scan, natural sort, wrap-around (pure)
│       ├── settings.rs        # settings model + JSON persistence (pure)
│       ├── slideshow.rs       # slideshow engine (interval, order, repeat) (pure)
│       └── commands/          # thin Tauri commands (images, settings)
├── tests/e2e/                 # embedded-WebDriver E2E specs + fixture generator
├── wdio.conf.js / wdio.landing.conf.js  # E2E configs (release binary)
├── plans/                     # gitignored — local plan docs
└── tmp/                       # gitignored — design screenshots
```

The frontend is plain JS loaded by Vite; `main.js` wires settings/theme,
the landing screen, the viewer, keyboard controls, drag & drop and CLI
arguments. Rust exposes the image-list and settings commands via
`#[tauri::command]` + `tauri::generate_handler!`; pure logic lives in the
`image_list` / `settings` / `state` / `viewer` / `landing` modules and is
unit-tested without a webview.

## GUI testing (Wayland / KDE Plasma 6.8, no X11)

**There is no Wayland-specific GUI-testing skill, and Orca computer-use does
not work for this app.** On pure Wayland (KDE Plasma 6.8.3), AT-SPI does not
expose webview content, and global input injection / screen capture are
portal-gated — no skill or workaround can reliably "click this pixel" or
assert on the window. Do **not** keep trying Orca/AT-SPI/screenshots for
webview verification; it is a structural limitation, not a missing tool.

**What works: the official embedded-WebDriver route.** The app is launched as
a real window on the live desktop; an embedded WebDriver HTTP server runs
**inside** the app (`tauri-plugin-wdio-webdriver`, debug/test only) and the
driver talks to that server over localhost HTTP — it never touches the
display. This is fully Wayland-agnostic and needs no X11, no external driver
binary and no display access.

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
  by `tests/e2e/fixtures/generate.mjs` (pure Node, no binary assets).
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
  order/repeat, settings) stays free of Tauri/I/O so it is unit-testable.
- **Testing**: every code change ships with tests. Which tests to run is
  **tiered by change size** (see below) — the full suite is not required for
  every tweak. Tests must pass before a phase is declared done.
- **Quality gate**: no phase starts without explicit user approval. After
  each phase, the user runs the app and approves; only then does the next
  phase begin. Tests passing is necessary but not sufficient.
- **Scope**: do not add frameworks, TypeScript, or build tooling beyond this
  stack without explicit approval.

## Pre-commit hygiene

A git hook (`.githooks/pre-commit`, enabled via `git config core.hooksPath
.githooks`) keeps every commit clean. It runs automatically on `git commit`
(and can be run any time with `npm run check`, which checks the whole
working tree):

- **Auto-fixes** (and re-stages): `cargo fmt` for Rust files, trailing
  whitespace and missing EOF newlines for text files.
- **Blocks** (fails the commit): `debugger` statements anywhere;
  `console.log` in app source (`src/`, excluding test files) — use
  `console.error`/`console.warn` instead.

If you clone the repo fresh, re-enable the hook once:

```bash
git config core.hooksPath .githooks
```

`npm run check` prints the same output and exits non-zero on failure. It
does not run the tests — formatting/hygiene only; the testing tiers below
still apply.

## Testing tiers

| Tier | When | What to run |
| --- | --- | --- |
| 0 — trivial | comments, copy, formatting, one-line CSS | none (or `npm run test:related -- <file>` if the file has tests) |
| 1 — small/local | one module, bug fix, small feature | `npm run test:related -- <file>` + `npm run test:rust:related -- <module>` |
| 2 — feature-level | new logic, new modules, cross-cutting | `npm run test:fast` (full vitest + cargo, ~3s) |
| 3 — chrome/layout/behavior | chrome, overlay, thumbnails, viewer/landing behavior | Tier 2 **+ `npm run test:e2e:viewer`** (+ `test:e2e:landing` if the landing screen changed) |
| 4 — phase complete / gate | before the user approves a phase | `npm run test:fast` + `npm run test:e2e` (both suites) |

Rules of thumb:

- **Never** run the E2E suites for Tier 0/1 changes — they build the release
  binary (~25–40s) and take ~4.5 min (viewer) / ~2 min (landing).
- `npm run test:related` is file-level: a change to a deeply shared module
  (e.g. `state.js`, `shortcuts.js`) pulls in most of the suite anyway — that
  is correct, don't fight it.
- The E2E suites are the only test that exercises the real window, the idle
  timer, the native pointer-leave events and the real rendering. Everything
  else is jsdom/cargo — do not substitute the E2E with unit tests, and do
  not add E2E tests for logic that unit tests already cover.

## Forbidden patterns

- No React/Svelte/Vue/Angular or any JS framework; no TypeScript.
- No new Tauri plugins without plan approval (fs/dialog are the only production plugins; `tauri-plugin-wdio-webdriver` is a test-only plugin, gated by the `wdio` cargo feature and never in release builds).
- No `unwrap()`/`expect()` in command paths — return `Result` instead.
- No untracked commits — the user commits; do not push or add remotes.
- No editing of `plans/` or `tmp/` (gitignored, local only).
- No ignoring `Cargo.lock` (this is a binary app — commit the lockfile).
