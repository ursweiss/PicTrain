# settings

## Purpose

The settings model: documented defaults, validation/merge rules, JSON
persistence with graceful degradation, platform-aware defaults, theme and
highlight application, and the tabbed settings modal. The frontend (pure
merge/apply) and the backend (persistence model) share the same defaults
and validation vocabulary.

## Requirements

### Requirement: Documented defaults

The system SHALL provide documented defaults for every setting: theme
system; highlight #d97706; wheel next-previous; zoom anchor mouse;
hold-navigation load; pan steps 250/500 px; window restore on; overlay
hides after 2 s, held while hovered; slideshow 5 s / simple / 0.5 s /
sequential / once; folder handling never / replace; cache limited, 168 h /
256 MiB per folder; platform-aware shortcuts; updates weekly, stable
channel. Frontend and backend defaults SHALL agree.

#### Scenario: Fresh install gets documented defaults

- **WHEN** the app starts without a settings file
- **THEN** every setting takes its documented default

### Requirement: Field validation

Merging a partial settings object over the defaults SHALL validate every
field: unknown or invalid values fall back to the defaults (enums have a
catch-all); numeric fields are range-checked (pan steps 10–2000 px;
transition duration 0.1–5 s rounded to 0.1 s; overlay hide delay 0–300 s,
where 0 means "never hide"); colors must be `#rrggbb`; a corrupt
update-check timestamp becomes "never checked" so checks are never blocked.

#### Scenario: Invalid enum falls back

- **WHEN** a settings file contains theme "neon"
- **THEN** the theme loads as "system"

### Requirement: Derived invariants

Merged settings SHALL satisfy the derived invariants: a pan step pair that
is individually valid but violates small < large is repaired (the small
step clamped below the kept large value; both reset when unrepairable).
Cache limits: explicit null means unlimited (never 0); invalid values fall
back to the safe default; in limit-using modes each folder SHALL keep at
least one positive limit (otherwise the folder falls back to the defaults);
neverCache keeps stored limits as-is.

#### Scenario: Pan step pair repaired

- **WHEN** panStepSmall is not smaller than panStepLarge and both are individually valid
- **THEN** the small step is clamped below the kept large value (or both reset to defaults when unrepairable)

#### Scenario: Cache limits without any limit are repaired

- **WHEN** a limited-mode folder policy has both limits unlimited
- **THEN** the folder falls back to the default policy (7 days / 256 MiB)

### Requirement: Persistence with graceful degradation

Settings SHALL persist as JSON in the app data directory
(`<data_dir>/pictrain/settings.json`). Loading SHALL merge a missing,
unreadable, corrupt, or partial file with the defaults — never failing the
app; unknown keys are ignored and legacy fields from older versions are
dropped without migration. Saving SHALL validate first (invalid saves are
rejected with a descriptive error), create parent folders, and write
pretty-printed camelCase JSON; round-trips SHALL preserve every field.

#### Scenario: Corrupt file yields defaults

- **WHEN** the settings file cannot be parsed
- **THEN** the app starts with the documented defaults (no error shown)

#### Scenario: Legacy field dropped without migration

- **WHEN** an older settings file with `folderHandling.recursive` loads
- **THEN** the legacy key is ignored, expandMode starts at "never", and sibling fields still merge

#### Scenario: Invalid cache policy rejected on save

- **WHEN** settings with a limit-using mode and a folder without any limit are saved
- **THEN** the save fails with a descriptive error and the file is not written

### Requirement: Platform-aware defaults

Defaults SHALL be platform-aware where behavior differs: the mouse-wheel
modifier defaults to Cmd (meta) on macOS and Ctrl elsewhere when the field
is missing; shortcut defaults use the Cmd-form on macOS and the Ctrl-form
elsewhere (the platform comes from the backend's platform command).

#### Scenario: Wheel modifier default on macOS

- **WHEN** a settings file without the wheel-modifier field loads on macOS
- **THEN** the modifier defaults to "meta" (Cmd)

### Requirement: Theme and highlight application

Applying settings SHALL set the document theme (`data-theme`: "light",
"dark", or the OS-resolved appearance for "system") and the `--highlight`
CSS variable. For "system", the live OS preference SHALL be resolved and
followed with a change listener (with a cleanup function); when no media
query support exists, the unresolved "system" value SHALL be kept so CSS
media queries can still apply.

#### Scenario: System theme follows OS changes

- **WHEN** the theme is "system" and the OS appearance changes
- **THEN** the document theme switches live without an app restart

### Requirement: Theme quick-cycle

The theme quick-cycle button SHALL cycle system → light → dark → system;
its icon and tooltip SHALL show the current theme and the next one; unknown
values fall back to "system".

#### Scenario: Cycle advances

- **WHEN** the user clicks the theme button while on "light"
- **THEN** the theme becomes "dark" and the tooltip names light → dark

### Requirement: Settings modal

The settings modal SHALL be a tabbed window (General, Viewer, Slideshow,
File & Folder, Cache, Shortcuts, Updates, About) with an Apply / Cancel / OK
footer. Edits SHALL stay in a local copy until Apply/OK persists them;
Escape, a backdrop click, or the close button SHALL cancel without saving.

#### Scenario: Cancel discards edits

- **WHEN** the user edits settings and presses Escape
- **THEN** nothing is persisted and the previous settings remain active

### Requirement: Modal tab behaviors

The Shortcuts tab SHALL offer capture-key binding (press keys → recorded),
conflict detection, and reset-to-defaults. The About tab SHALL be
display-only: its links open in the default browser through the opener
plugin — the webview never navigates. The Updates tab SHALL label the
installation type and gate the in-place update action on macOS until it is
acknowledged.

#### Scenario: About links leave the app

- **WHEN** the user clicks a link in the About tab
- **THEN** it opens in the default browser (the webview stays on the app)
