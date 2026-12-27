# PicTrain Style Guide

The UI style reference for PicTrain (PT-39). It answers two questions:

1. **Which style do I use here?** — canonical tokens and scales (colors,
   type, radius, spacing, elevation, z-index, icon sizes) and the pattern
   each component family uses (buttons, boxes, form controls, states).
2. **What do I do when no style fits?** — the new-style process (§1.2).

**The CSS is the single source of truth.** `src/style.css` (plus
`src/icons.js` / `src/assets/icons/*.svg`) *is* the style; this guide is the
usage reference and decision record for it. When the guide and the CSS ever
disagree, the CSS wins and the guide is wrong — fix the guide.

Related docs: [settings.md](settings.md) (theme + highlight settings),
[architecture.md](architecture.md) (frontend structure, hero art).

---

## 1. Purpose & scope

### 1.1 Scope

- Covers everything user-visible in the app window: themes, chrome, viewer,
  landing screen, settings modal, dialogs, overlays, icons.
- Does **not** cover: the OS window frame (decorations are off — the shell
  *is* the window), packaged app icons (see `docs/distribution.md`), or the
  native OS dialogs (Open/Open folder — outside our styling reach).

### 1.2 New styles: propose first

When a feature needs a style this guide does not cover (a new color role, a
new size tier, a new pattern):

1. **Check this guide first** — pick the closest existing pattern, tier or
   token, even if it needs a small adaptation.
2. **If nothing fits, propose the new style to the maintainer** — what it
   is, why the existing scales do not cover it, and where it will appear.
3. **On approval**: implement it in `src/style.css` (tokenize where
   possible) **and update this guide in the same commit** — the new
   token/step/pattern goes into the matching table here.
4. **Never** add ad-hoc one-off values that bypass the guide. Very dedicated
   one-off styles (unlikely to be reused) are allowed only as documented
   exceptions (§2.4).

## 2. Colors

### 2.1 Theme mechanism

`data-theme` on `<html>` is `light`, `dark` or `system` (set by `applyTheme`
in `src/settings.js`; `system` resolves via `prefers-color-scheme` and
follows live OS changes). Every color is a CSS variable defined in the
theme blocks of `src/style.css`:

- `:root` — dark defaults + **theme-invariant** tokens,
- `html[data-theme="light"]` and `html[data-theme="dark"]`,
- `html[data-theme="system"]` (dark fallback) +
  `@media (prefers-color-scheme: light) html[data-theme="system"]`.

**Adding a token**: theme-dependent tokens go into **all four** theme
blocks; theme-invariant tokens (same value in both themes) only into
`:root`. CSS has no DRY mechanism without a preprocessor (forbidden by
scope rules), so the duplication across blocks is intentional — keep the
blocks in sync.

### 2.2 Token tables

| Token | Light | Dark | Use for |
| --- | --- | --- | --- |
| `--highlight` | `#d97706` (default) | same | The accent: active toggles, primary buttons, focus rings, progress fills, capture state. **User-configurable** (General tab → highlight color; see [settings.md](settings.md)) |
| `--bg` | `#f4f5f7` | `#0e1116` | App background (the shell) |
| `--bg-alt` | `#ffffff` | `#161a21` | Elevated surfaces: dialogs, cards, banners; hover backgrounds for borderless controls |
| `--fg` | `#1a1d24` | `#e6e9ee` | Primary text |
| `--muted` | `#5b6472` | `#9aa3b0` | Secondary text, meta readouts, field legends, ghost-icon resting color |
| `--border` | `#d9dce1` | `#2a2f38` | Hairline borders (the 1px standard) |
| `--control-bg` | `#ffffff` | `#1d222b` | Input / select / control backgrounds |
| `--shadow` | `rgba(15, 23, 42, 0.18)` | `rgba(0, 0, 0, 0.5)` | Shadow color (see §5.2) |
| `--on-accent` | `#ffffff` | `#ffffff` | Text on highlight/danger surfaces (CTAs, primary/danger buttons, active toggles) |
| `--danger` | `#dc2626` | same | Solid danger accents: danger buttons, update badge, error text, macOS-warning title/border |
| `--danger-bg` | `#fff1f2` | `#3b1520` | Error / conflict box background |
| `--danger-fg` | `#7f1d1d` | `#ffd7de` | Error / conflict text |
| `--danger-border` | `#f3b6c2` | `#6d2436` | Error / conflict box border (subtle — one style for all boxes) |
| `--chrome-bg` | `rgba(255, 255, 255, 0.82)` | `rgba(22, 26, 33, 0.82)` | Translucent chrome bars (= `--bg-alt` at 82 % alpha, with `backdrop-filter: blur(12px)`) |
| `--backdrop` | `rgba(8, 10, 14, 0.55)` | same | Modal backdrops (settings, confirm, expand dialog) |

### 2.3 Usage rules

- **Never hardcode hex/rgba in component rules** — use a token. The only
  exceptions are the documented dedicated styles below.
- **Danger split**: error/conflict *boxes* use the subtle trio
  (`--danger-bg` / `--danger-fg` / `--danger-border`); *interactive or
  attention* danger elements (buttons, badge, warning title, error text)
  use solid `--danger`.
- Light/dark error variants are **not** separate rules — the tokens resolve
  per theme, so an error box needs one rule, not one per theme.
- `--on-accent` (white) assumes a dark-enough accent; the default
  `--highlight` works. A user-picked very light highlight is the user's
  choice (documented in settings.md).

### 2.4 Dedicated exceptions (stay as-is, documented)

| Style | Where | Why |
| --- | --- | --- |
| `#79828F` / `#8E97A5` + background knockouts | landing-hero / app-icon art | Fixed art, not UI color. The knockouts must match `--bg` / `--bg-alt` — keep them in sync when theme values change (§9.4) |
| `#e81123` / `#c50f1d` | titlebar close hover/active | OS window-frame convention (Windows red), deliberately different from `--danger` |
| `rgba(220, 38, 38, 0.1)` | macOS update warning | `--danger` at 10 % — the warning-box tint, one-off |
| `border-radius: 4px` | update progress bar | Half of the 8px bar height — the effective clamp for a pill-shaped bar |

## 3. Typography

### 3.1 Stacks

- UI: `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` (on `body`).
- Values (hex codes, raw error text): `ui-monospace, SFMono-Regular, Menlo, monospace`.

### 3.2 Type scale

| Size | Role | Examples |
| --- | --- | --- |
| `0.8rem` | Captions, hints, chips, compact buttons, uppercase field legends | `.settings-label`, `.shortcut-chip`, `.settings-idle-hint` |
| `0.85rem` | Meta readouts | counter, zoom %, version, license, cache field labels, shortcut labels, conflict text |
| `0.9rem` | Body, controls, dialog/footer buttons | `.viewer-name`, inputs, `.settings-option-desc`, dialog buttons |
| `0.95rem` | Emphasized labels | radio/checkbox labels, `.settings-option-label` |
| `1rem` | Input/select text, hero CTA | numeric inputs, `.landing-open` |
| `1.1rem` | Modal title | `.settings-modal-header h2` |
| `1.2rem` | About-tab name | `.settings-about-name` |

Rules: pick a size from this table — do not invent in-between values.
Numbers that change (counter, zoom %, numeric inputs) use
`font-variant-numeric: tabular-nums`.

### 3.3 Weights

| Weight | Role |
| --- | --- |
| 400 | Body text |
| 600 | Buttons, tabs, option labels, chip keys, banner text |
| 650 | Headings: modal title, About name, confirm/dialog titles, emphasized option labels, field legends |
| 700 | Section group titles (`.settings-group-title`), macOS-warning title |

### 3.4 Letter-spacing & line-height

- Letter-spacing: `0.01em` (hero CTA, modal title, About name, pill
  buttons) · `0.06em` (uppercase field legends) · `0.14em` (landing
  divider) · `0.3px` (titlebar brand — dedicated).
- Line-height: `1.4` body/descriptions · `1` for icon-button content
  (centering) · `1.3` for the straddling field legend (dedicated — the
  straddle geometry depends on it).

## 4. Spacing & sizing

### 4.1 Units

`rem` for settings panes, dialogs and text-driven spacing; `px` for viewer
chrome and floating elements (they sit over images and keep exact pixel
geometry).

### 4.2 Control heights

| Height | Where |
| --- | --- |
| 28px | Titlebar buttons (OS frame convention) |
| 34px | Viewer bar / activity / pill buttons; settings-modal close |
| 40px | Topbar icon buttons (landing topbar, viewer home), stepper buttons |
| 44px | Viewer arrows (circles floating over the image) |

### 4.3 Widths & gaps

- Numeric inputs: 72px (steppers), 90px (cache fields); selects
  `min-width: 72px`; zoom-percent readout `min-width: 3.2rem`.
- Gaps: `0.35–0.45rem` tight clusters (icon rows, chips, option groups) ·
  `0.55–0.7rem` control groups · `0.75rem+` between field cards.
- Pane rhythm: field-card internal gap `0.45rem`; inter-card pane gap
  `1.25rem`; section group title `margin-top: 0.75rem` (0 for the first).

## 5. Radius, elevation, z-index

### 5.1 Radius scale

| Token | Value | Role |
| --- | --- | --- |
| `--radius-sm` | 6px | Micro ghost controls: titlebar buttons, shortcut chips, error-copy ghost |
| `--radius-md` | 8px | Standard controls: buttons, inputs, selects, steppers, thumbs, links, error boxes |
| `--radius-lg` | 10px | Boxes/cards: settings fields, shortcut rows, banners, transition menu |
| `--radius-xl` | 12px | Dialogs + floating chrome: confirm/expand dialogs, activity bar, app shell |
| `--radius-2xl` | 14px | Settings modal |
| `--radius-full` | 999px | Slideshow pill, spinner chip, pill buttons |

Pick from the ladder. Circles use `50%` (viewer arrows, badge dot); the
progress bar's `4px` is the documented exception (§2.4).

### 5.2 Shadow ladder

| Shadow | Where |
| --- | --- |
| `0 4px 24px var(--shadow)` | Images (viewer) |
| `0 8px 30px var(--shadow)` | Raised surfaces: hero CTA, error banner, activity bar, slideshow pill, app error |
| `0 -8px 24px var(--shadow)` | Upward-opening menus (transition menu) |
| `0 20px 60px var(--shadow)` | Dialogs (confirm, expand) |
| `0 30px 90px var(--shadow)` | Settings modal |
| `0 0 0 2px var(--highlight)` | Selection ring on the active thumbnail (dedicated) |

### 5.3 Z-index ladder

| Tier | Layer |
| --- | --- |
| 5 | Viewer arrows |
| 6 | Bottom chrome (bar + thumbnail strip) |
| 7 | Loading spinner |
| 10 | Settings in-modal confirm overlay |
| 12 | Floating topbar / activity bar / slideshow pill |
| 13 | Pill transition menu |
| 50 | Settings modal backdrop |
| 60 | Expand-dialog backdrop |
| 100 | App error banner |

New overlays pick the nearest tier — never invent an in-between number
without maintainer confirmation.

## 6. Buttons & states

### 6.1 Text-button tiers

| Tier | Padding | Font | Radius | Example |
| --- | --- | --- | --- | --- |
| compact | `0.3rem 0.6rem` | 0.8rem/600 | md | Shortcut capture/reset |
| standard | `0.4rem 0.9rem` | 0.9rem/600 | md | In-pane actions (clear cache, reset all), update button |
| dialog | `0.45rem 1rem` | 0.9rem/600 | md | Confirm / expand-dialog buttons |
| footer | `0.5rem 1.25rem` | 0.9rem/600 | md | Modal footer primary/secondary |
| hero | `0.75rem 2.2rem` | 1rem/600 | md | Landing open button |

### 6.2 Button families & hover language

| Family | Resting | Hover |
| --- | --- | --- |
| Ghost icon over content (landing topbar, viewer home) | transparent, `--muted` | `--highlight` color + `--bg-alt` bg |
| Chrome icon button (titlebar, settings close) | transparent, `--muted` | `--fg` color + `--control-bg` bg |
| Bar button, bordered (`.viewer-btn`) | transparent, `--border` border | `--control-bg` bg + `--muted` border |
| Bar button, borderless (activity, pill) | transparent | `--bg-alt` bg + `--border` border |
| Standard bordered (in-pane actions) | `--control-bg` bg, `--border` border | `--muted` border |
| Primary | `--highlight` bg + border, `--on-accent` text | `filter: brightness(1.12)` |
| Danger | `--danger` bg + border, `--on-accent` text | `filter: brightness(1.12)` |

All hover transitions: `0.15s ease` (§10).

### 6.3 State matrix

| State | Rule |
| --- | --- |
| Hover | Per family table above, `0.15s ease` |
| Active / pressed (toggles) | `.active` or `[aria-pressed="true"]` — see the per-context languages below |
| Disabled | `opacity: 0.55` + `cursor: not-allowed` (running update button, disabled cache fields) |
| Focus-visible | Global: `outline: 2px solid var(--highlight); outline-offset: 2px` on buttons/links/`[tabindex]`; inputs inside a bordered wrapper (stepper number input) use `outline-offset: -2px`; standalone inputs/selects use the outward 2px |

Active/inactive language per context (intentionally different):

- **Bar buttons** (viewer, activity, pill): filled `--highlight` +
  `--on-accent` — a toggle reads as "engaged".
- **Sidebar tabs / transition-menu items**: `--highlight` *text* on
  `--control-bg` / `--bg-alt` — navigation selection, not engagement.
- **Thumbnails**: `--highlight` border + `0 0 0 2px` ring — selection over
  content.
- **Shortcut capture row**: the row gets a `--highlight` border + ring and
  its capture button fills with `--highlight`.

## 7. Boxes & panels

### 7.1 Settings field card (canonical box)

The PT-31 pattern — every settings field group is a subtle bordered card:
`1px solid var(--border)`, `--radius-lg`, padding `0.7rem 0.85rem`
(`0.95rem` top when it carries a header), internal gap `0.45rem`. The
header **straddles the top border** (fieldset-legend look): absolutely
positioned at `top: 0`, `translateY(-50%)`, carrying the pane background
(`--bg-alt`) plus `0 0.4rem` horizontal padding, `line-height: 1.3`.
Border-only (no fill) keeps the flat control language — controls inside stay
visible in both themes.

### 7.2 Dialogs (confirm / expand)

`width: min(400–420px, 88%)`, `--bg-alt` surface, `--radius-xl`, shadow
`0 20px 60px`, padding `1.1rem 1.2rem`. Title `1rem`/650, body text
`0.9rem` `--muted` lh `1.4`, actions right-aligned with gap `0.55rem`
(dialog button tier). The expand dialog (PT-14) follows the same recipe —
copy it, do not re-invent.

### 7.3 Settings modal

`min(880px, 94vw)` × `min(620px, 88vh)`, `--radius-2xl`, shadow
`0 30px 90px`, entrance `settings-modal-in 0.18s`. Header (padding
`0.9rem 1.2rem 0.7rem`, border-bottom), 176px sidebar (tab buttons:
0.9rem/600, `--muted` → hover `--fg`, active `--highlight`), content
padding `1.1rem 1.2rem 0.8rem`, footer (border-top, gap `0.55rem`, footer
button tier).

### 7.4 Translucent chrome bars

Viewer bar and thumbnail strip: `--chrome-bg` +
`backdrop-filter: blur(12px)` + `1px solid var(--border)` top border.
Bar min-height 48px; thumb strip 112px.

### 7.5 Floating chrome

Activity bar (`--control-bg`, `--radius-xl`, shadow `0 8px 30px`, z 12) and
slideshow pill (`--radius-full`, same shadow, bottom-center, z 12); the
transition menu opens upward (`--radius-lg`, shadow `0 -8px 24px`, z 13).

### 7.6 Banners & error boxes

- Update banner: `--highlight` border, `--radius-lg`, `--bg-alt` bg.
- macOS update warning: dedicated (§2.4) — `--danger` border, tinted bg,
  colored title.
- Error / conflict boxes (app error, cache/pan errors, conflicts, conflict
  chips): the danger trio tokens, `--radius-md`, padding
  `0.5–0.55rem 0.65–0.75rem`, text 0.8–0.85rem.

## 8. Form controls

### 8.1 Inputs & selects

Inputs: `--control-bg` bg, `1px solid var(--border)`, `--radius-md`, `--fg`
text, focus per §6.3. Selects: `appearance: none` + a custom chevron in a
wrapper (`.settings-select-wrap` — WebKit ignores native backgrounds); the
14px chevron is `--muted`, `pointer-events: none`, right-aligned.

### 8.2 Stepper (number with −/+)

The dedicated pattern for numeric settings (interval, transition duration,
pan steps, hide-after):

- Wrapper `.settings-stepper`: inline-flex, `1px solid var(--border)`,
  `--radius-md`, `overflow: hidden`, `width: fit-content`.
- Step buttons `.settings-step`: 40px wide, `--control-bg` bg, hover
  `--bg-alt`, 14px icon (`minus`/`plus`).
- Number input: 72px wide, **no border of its own** (the wrapper carries
  it), `text-align: center`, `tabular-nums`, focus `outline-offset: -2px`
  (inset — inside the bordered wrapper).

### 8.3 Radio / checkbox

`accent-color: var(--highlight)`, 16×16px, label 0.95rem `--fg`, gap
`0.55rem`. Mode options with descriptions stack label (0.95rem/650) +
detail (0.8rem `--muted` lh 1.4) in a `.settings-option` grid row.

### 8.4 Color field

52×36px swatch (`--radius-md`, 2px padding) + monospace hex text input
(max-width 120px, `text-transform: lowercase`).

## 9. Icons

The rule itself — SVG files, never font glyphs — is a durable decision:
[ADR-00006](adr/00006-svg-icons-not-font-glyphs.md).

### 9.1 File convention

Every UI icon is an **SVG file** in `src/assets/icons/*.svg`, imported as
raw markup (Vite `?raw`) and registered in `src/icons.js` (`ICONS`);
consume via `icon(name)` (unknown names return `""` — never throws). Files
follow the Feather-style convention:

- `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`,
  `stroke-width="2"`, `stroke-linecap="round"`, `stroke-linejoin="round"`.
- A stable `data-icon="<name>"` marker on the root `<svg>` — tests and
  consumers assert on that marker, never on glyph codepoints.
- `aria-hidden="true"` (the button carries the accessible name).

### 9.2 Size slots

Baked `width`/`height` attributes are fallback defaults; **CSS owns the
slot size**:

| Size | Slot |
| --- | --- |
| 12px | Chip remove, transition chevron |
| 14px | Select chevron, stepper ± |
| 18px | Standard UI icon: viewer home, About links, titlebar buttons, landing topbar |
| 20px | Spinner, drop hint |
| 22px | Viewer arrows |

### 9.3 No glyphs

**Never render an icon as a font glyph.** Glyphs render with inconsistent
vertical metrics across platforms (the half-filled-circle bug) and cannot be
aligned reliably. If a new icon is needed: add the SVG file (with the
`data-icon` marker) and register it in `ICONS`. The pre-commit hook blocks
the migrated icon glyphs (▶ ⏸ ❚ ⚙ ‹ › ⛶ ☀ ☾ ◐ and their entities). Plain
text stays plain text (e.g. "Fit", "Sequential", "Once") — only icons are
SVGs.

### 9.4 Exceptions

- **Brand/fill icons**: `github` (fill-based, 16 viewBox — brand artwork);
  `play`/`pause`/`system` carry inner `fill="currentColor"` shapes inside
  the stroke convention.
- **Fixed art**: `app-icon` and the `landing-hero-dark` /
  `landing-hero-light` variants are artwork, not currentColor icons — not
  registered in `icons.js`, imported directly where used. The landing hero
  is monochrome, exactly two shades per variant (structure mid-grey, photo
  silhouette knocked out to the theme background), flat (no drop shadow),
  sized in CSS (156px landing, 96px About tab), one variant shown per theme.
  **The knockouts must match `--bg` / `--bg-alt`** — update the SVGs if the
  theme values ever change.

## 10. Motion

| Duration | Where |
| --- | --- |
| `0.15s ease` | Standard hover/state transitions |
| `0.2s ease` | Chrome show/hide + slide transforms (topbar, activity bar, pill, bottom chrome) |
| `0.18s ease-out` | Settings-modal entrance (one-off) |
| `1.1s ease-in-out infinite` | Shortcut-capture pulse (one-off) |

The slideshow image transition duration is a **runtime variable**
(`--transition-duration`, user setting) — not part of the style scale.

`prefers-reduced-motion: reduce` disables decorative animation (the loading
spinner today). New decorative animations must honor it too.

## 11. Accessibility

- `:focus-visible` is global (buttons, links, `[tabindex]`) — never remove
  it; the transition-menu items are the only exception (background
  affordance instead of outline, documented in §6.3).
- Icon-only buttons carry `aria-label` + `title` (with the shortcut).
- Toggles use `aria-pressed`; menu options use `aria-checked` (+ the
  matching state class).
- Color contrast relies on the token pairs above (`--fg`/`--bg`,
  `--muted`/`--bg`, `--on-accent`/`--highlight`/`--danger`); the
  user-configurable `--highlight` keeps its default for a reason (§2.3).

## 12. Class naming & file organization

- **Component prefixes**: `landing-`, `viewer-`, `settings-`, `shortcut-`,
  `titlebar-`, `expand-dialog-`, `thumb-` — kebab-case, one concern per
  component. Shared/base rules (buttons, focus, theme blocks) live at the
  top of `style.css`.
- **State classes**: component state uses plain state names (`.active`,
  `.capturing`, `.conflict`, `.has-update`); transient visual states use
  `.is-*` (`.is-visible`, `.is-entering`, `.is-leaving`, `.is-panning`);
  removed-from-layout uses `[hidden]`.
- **File layout**: `src/style.css` is the single stylesheet, organized in
  commented sections — shell/themes → base + app error → landing → viewer →
  viewer overlay → slideshow → settings modal → expand dialog → shortcuts →
  titlebar. New rules go into the matching section; new tokens go into the
  theme blocks (§2.1) **and** the tables in this guide.

## 13. New-feature checklist

- [ ] Styles picked from this guide's scales/tiers — or the new style was
      proposed, approved, **and added to this guide in the same commit**?
- [ ] Colors via tokens only? New tokens in all theme blocks + §2.2?
- [ ] Button tier (§6.1) + family/hover (§6.2) + state matrix (§6.3)?
- [ ] Box pattern matches an existing recipe (§7)?
- [ ] Icons: SVG file + `icons.js` registration + `data-icon` marker +
      slot size (§9)? No font glyphs?
- [ ] New overlay uses a z-index ladder tier (§5.3)?
- [ ] Focus-visible + aria attributes intact (§11)?
- [ ] Reduced motion honored for new animations (§10)?
- [ ] Verified per the testing tier (AGENTS.md — chrome/layout changes are
      Tier 3+)?
