# UI v2 — design guide

Owner direction (2026-10-05): the old "book" look (serif type, paper colors,
15 themes, everything separated by thin rules) made the story hard to follow.
UI v2 is a **professional application**: one component system (Mantine), one
sans font, light and dark, clear surfaces. Every element must help the reader
understand the change; anything that doesn't is noise and goes.

This replaces `.plan/08-design-language.md` for everything visual (the owner
overrode its "no cards / no pills / no shadcn look" rules).

## Stack

- **Mantine v9** (`@mantine/core`, `@mantine/hooks`): every control and surface.
  Import components from `@mantine/core`; the theme is `src/design/mantine.tsx`.
- **Tabler icons** (`@tabler/icons-react`), 16 px in text, 18 px in icon
  buttons, `stroke={1.8}`. Icons support a label; they never replace one
  that a reader needs (except well-known actions with a tooltip and `aria-label`).
- **CSS Modules** for layout and for what Mantine doesn't draw (code, diff
  blocks, diagrams). Use the app tokens below, or `var(--mantine-…)`.
- Light and dark only (`src/design/themes.ts`), plus "System". Every screen
  must look right in both.

## Tokens (for CSS Modules)

| Token | Use |
|---|---|
| `--paper` | page background |
| `--paper-2` | secondary surface (sidebars, code headers, hovered rows, inset panels) |
| `--ink`, `--ink-2`, `--ink-3` | text: primary, secondary (meta), tertiary (line numbers) |
| `--rule` | borders of cards, inputs, panes |
| `--mark`, `--mark-ink`, `--on-mark`, `--mark-wash` | the one accent (indigo): primary action, current item, note markers |
| `--diff-add(-ink)`, `--diff-del(-ink)` | added / deleted lines |
| `--syn-*` | syntax colors |
| `--font-sans` (Inter), `--font-mono` (JetBrains Mono) | `--font-serif` is Inter too: never design for a serif |
| `--s-1 … --s-9` | 4, 8, 12, 16, 24, 32, 48, 72, 112 px |

Mantine equivalents: `var(--mantine-color-body)`, `var(--mantine-color-dimmed)`,
`var(--mantine-color-default-border)`, `var(--mantine-primary-color-filled)`.

## Typography

| Role | Size / weight |
|---|---|
| Page title (h1) | 24–28 px / 650 (`PageHeader`, `.page-title`) |
| Section title (h2) | 18–20 px / 650 |
| Card title (h3) | 15–17 px / 600 |
| Body, story prose | 15 px / 400, line-height 1.65, max ~70 characters a line |
| Meta, labels, captions | 12–13 px, `c="dimmed"` |
| Small label above a title (kicker) | 12 px / 600, uppercase, 0.04em, dimmed — at most one per block |
| Code, paths, ids, shas | JetBrains Mono, 12.5–13 px |

No serif anywhere. No letter-spaced caps for anything but the small labels.
Sentence case everywhere ("Tell the story", not "TELL THE STORY").

## Surfaces instead of lines

The old UI separated everything with 1 px rules: lists of rules, sections of
rules, panes of rules. Don't. Structure with:

- **Cards** (`<Card>`, bordered, radius md, padding lg) for things a reader
  picks or reads as a unit: a story in the library, a settings group, the
  consent preview, a diff block, a file of the Diff page, a check in Doctor.
- **Paper / `--paper-2` panels** for secondary areas: sidebars, the story's
  outline, code headers, inset notes.
- **Spacing** between groups (24–32 px) rather than a divider.
- **Selectable lists** (directories, commits, steps, files) are rows with
  padding, radius and a hover/selected background (`NavLink`, or a button
  styled the same) — never a stack of rules.
- A `Divider` only where two unrelated regions touch and spacing can't do it.

## Components to reach for

| Need | Use |
|---|---|
| Primary action (one per view) | `Button` (filled, indigo) |
| Secondary actions | `Button variant="default"` or `"subtle"`; icon-only: `ActionIcon` + `Tooltip` + `aria-label` |
| Mode switches (Split / Unified, All / Story / Other) | `SegmentedControl` |
| Sections of one page | `Tabs` |
| Model / effort pickers | `NativeSelect` (tests read its `<option>`s) |
| Text input | `TextInput` with a `label` |
| Metadata (repo, sha, status, counts, model) | `Badge` (light) — a few per item, not a wall |
| Status words | `StatusBadge` (`src/ui/StatusBadge.tsx`) |
| Errors, warnings, notices | `Alert` (red / yellow / blue / gray), with a title |
| Progress | `Progress`, `Loader`, `RingProgress`; stages: `Timeline` |
| Key–value facts | `Table` (2 columns) or a `SimpleGrid` of label/value |
| Lists of runs, calls | `Table` (striped, highlightOnHover) |
| Keyboard keys | `Kbd` |
| Loading | `Skeleton` |
| Scrollable panes | native overflow with the app's scrollbar, or `ScrollArea` |
| Menus, popovers, dialogs | `Menu`, `Popover`, `Modal` |
| Empty pages | `EmptyState` (`src/ui/EmptyState.tsx`) |
| Page top | `PageHeader` (`src/ui/PageHeader.tsx`) inside `Container` |

## Color

- Neutral by default. Color carries meaning only: indigo = action / current /
  "this is what the story points at"; green = added / ok; red = deleted /
  failed; yellow = needs attention; gray = set aside.
- No decorative tints, gradients or colored section backgrounds.
- Text contrast ≥ 4.5:1 in both schemes (the theme tests check the tokens).

## Layout

- The app header (`TopBar`) is sticky, 56 px: brand + main navigation on the
  left, the change being read in the middle, view switch, Claude Code status,
  Settings and theme on the right.
- Pages: `Container size="lg"` (forms, progress) or `"xl"` (library) with
  `PageHeader` first. Phones: one column, 16 px gutters, no horizontal scroll.
- The story reader uses the full width (see below).

## Page targets

**Library (`/`)**: header "Stories" with "New story" (primary). A card
"Tell the story of a change" with the input and its button. Filters as a
row (search, repository `Select`, status `SegmentedControl`). Stories as a
grid of cards (`SimpleGrid` 1/2/3 columns): repository and change badges, the
headline (2 lines max), status, a meta line (files · steps · date · models).
Running stories show a `Progress`.

**New story (`/new`)**: header; two cards side by side — "Repository" (path
input, recent repositories and folders as a selectable list) and "Change"
(`Tabs`: A commit / A branch / A range; commits as selectable rows with sha,
subject, author, age and "Told" badge). A sticky bottom action bar (Paper,
shadow) with the pick, the models from Settings and "Tell the story".

**Run (`/run/:id`)**: header; main column: a card with overall `Progress`,
elapsed time and Stop; the stages as a `Timeline` (check / loader / x icons,
the live summary under the current stage, files read as small badges). Right
column: the Models card. Consent: one card with the facts as a table and
"Send and tell the story" / "Cancel". Endings: an `Alert` (red failure with
its facts table; gray stopped; yellow too large) with the actions.

**Story reader (`/s/:id`)**: one screen, three regions:
1. A compact story header: badges (repository, change, date, author, files)
   then the headline (20–24 px / 650) and Export on the right.
2. **Outline** sidebar (≈ 260 px, `--paper-2`): the steps as a vertical list
   — number, full title (wraps), and a small "n notes" — current step
   highlighted. Below 1400 px (a sidebar would leave a Split diff under 36
   columns) it becomes a horizontal row of steps.
   It stays the `navigation "Steps"` with buttons and `aria-current="step"`.
3. The step: explanation pane (≈ 440–520 px, readable prose, the step's
   kicker "Step 3 of 9", title, thesis, then body; the notes list as compact
   rows) and the code pane (diff blocks as cards with a file header; notes as
   numbered markers and an inline callout card, not an overlay). The pager
   (Previous / Next note, Next step) sits at the bottom of the explanation.

**Diff page**: file list sidebar (selectable rows with +/− counts and step
number), files as cards with sticky headers, `SegmentedControl` All / Story /
Other, `Switch` for wrap.

**Settings, Doctor**: cards per group; Doctor's checks as rows with a status
`ThemeIcon`, recent calls as a `Table`.

## Keep while redesigning

- Roles, accessible names, `aria-current`, `data-*` hooks and keyboard
  behavior the e2e tests use — change a test only when the change is
  deliberate, and say why in the commit.
- Performance: big steps (250 blocks) render lazily; don't wrap every code
  line in Mantine components — code rows stay plain elements styled by CSS.
- The offline page (`src/export`) renders the same reader: it must work
  without the engine.
