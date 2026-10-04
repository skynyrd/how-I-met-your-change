# Epic 08 — Design Language & Visual Identity

> Status: DRAFT. Can start immediately, in parallel with the engine work. It
> needs only Epic 01. Navigation is decided (Q6: chapters +
> scrollytelling, see Epic 09).

## Purpose

Give *How I Met Your Change* its own visual identity: an **interactive
technical essay**, not an AI SaaS app. Define the principles, tokens,
typography, motion and primitive components that every UI epic (09–12, 15)
uses, so that four different agents produce one coherent product.

## Scope

In scope:
- Design principles and anti-patterns
- Typography system, color system (light/dark), spacing, grid, rules
- Motion principles and the motion token set
- Primitive components (visual only, no data fetching)
- The visual language for evidence levels, change status, and "story vs.
  other"
- A living **specimen page** (`/specimen`) and tokens as CSS custom
  properties

Out of scope: page-level layouts and flows (Epic 09), the diff viewer
(Epic 11), diagram layout algorithms (Epic 10).

## Direction (proposal): "The Annotated Edition"

The story reads like a **well-edited long-form technical feature**, the kind
of piece a great engineering publication would commission. The code appears
as **exhibits**. Evidence and asides live in the **margins**, as sidenotes.
One ink color marks *the change itself*.

References for the target feel (not to copy):
- Bartosz Ciechanowski's interactive explainers: explanation-first, with
  quiet, precise interactivity
- Distill.pub articles: margin notes, figures, a scholarly yet warm tone
- The Pudding and NYT interactive features: scrollytelling, sticky figures
- Stripe Press and Increment: typographic confidence, editorial restraint
- Edward Tufte's sidenotes and small multiples
- Apple product storytelling: one idea per moment, motion that reveals
  structure

### Principles

1. **Typography carries the hierarchy.** Size, weight, case and spacing do
   the work, not boxes, badges or color fills.
2. **One accent, one meaning.** A single "editor's mark" color (proposal:
   vermilion) means *this is what changed / what matters now*. It is never
   decorative.
3. **Rules, not cards.** Hairline rules and whitespace separate content.
   Rounded containers are an exception that needs a reason (e.g. a floating
   popover).
4. **Code is an exhibit.** It sits on the page, set in a fine monospace, with
   a gutter, no heavy frame, unrelated lines dimmed and key lines marked.
5. **The margin is a feature.** Evidence, annotations, "why it's here" and
   cross-references go in sidenotes on wide screens and inline notes on
   narrow ones.
6. **Motion explains causality.** Elements move only to show where
   something came from or went to, and what changed. Nothing pulses,
   glows or bounces.
7. **Calm density.** Generous leading and margins, but no giant hero copy.
   The headline is a sentence, not a slogan.
8. **Honest about uncertainty.** Evidence levels are visible but quiet, and
   typographic rather than iconographic.

### Anti-patterns (reject in review)

- Purple/blue AI gradients, glows, glassmorphism, neon borders
- Sparkle or "magic" icons, robot avatars, "AI-generated" badges
- Chat bubbles, a chat sidebar, typing indicators with dots
- Card grids, dashboard tiles, KPI blocks (exception: the library's story
  cards, at the owner's request — see "Library cards and badges")
- Pills and tags everywhere. Chips only for genuinely selectable filters
- Default Tailwind/shadcn look: `rounded-xl`, `shadow-md`, slate palette,
  Inter at 14 px
- Emoji as UI
- Huge hero headline with a gradient underline

## Typography (proposal — finalize in this epic)

| Role | Proposal (open-licensed, self-hosted) | Use |
|---|---|---|
| Narrative serif | **Newsreader**, Source Serif 4, or Literata (pick one) | Body prose, headlines, chapter titles |
| Structural sans | **Instrument Sans**, IBM Plex Sans, or Public Sans (pick one; avoid Inter for identity) | Kickers, labels, UI controls, numerals, captions |
| Code mono | **JetBrains Mono**, Commit Mono, or IBM Plex Mono (pick one) | Code, inline identifiers, file paths |

- Reading measure 60–70 characters. Body around 19–21 px desktop, 17–18 px
  mobile, line-height ~1.55.
- A modular scale (e.g. 1.25) for headings. Chapter numerals are set large
  in the sans with tabular figures ("03").
- Kickers in small caps / letter-spaced sans ("THE NEW MODEL").
- Inline code identifiers in the mono at 0.9em with no background fill. An
  accent underline on hover makes them links to code.
- All fonts are self-hosted (privacy: no Google Fonts requests from a local
  app).

## Color (proposal)

| Token | Light ("Day edition") | Dark ("Night edition") | Meaning |
|---|---|---|---|
| `--paper` | warm off-white (~#F6F2EA) | deep warm black (~#15140F) | page |
| `--ink` | near-black (~#1B1A17) | warm off-white (~#ECE6DA) | text |
| `--ink-2` | 62% ink | 65% ink | secondary text |
| `--ink-3` | 38% ink | 40% ink | dimmed code, rules |
| `--rule` | 14% ink | 18% ink | hairlines |
| `--mark` | vermilion (~#D2461B) | lighter vermilion (~#FF7A4D) | *the change*, current focus |
| `--mark-wash` | mark @ 10% | mark @ 16% | highlighted code lines |
| `--before` | graphite (~#6B6A66) | (~#9A978F) | "before" states, removed things |
| `--diff-add` / `--diff-del` | desaturated green/red | desaturated green/red | **Diff mode only** (GitHub familiarity) |

- Story mode **does not use green/red**. "Added" is ink + mark. "Removed"
  is `--before` + strikethrough or ghosting. Diff mode uses familiar
  (desaturated) diff colors.
- Contrast: body text AAA; secondary text and dimmed code still AA for
  meaningful text. Dimmed *unrelated* code may go below AA by design, but
  focusing it must restore contrast.
- Syntax highlighting: a custom Shiki theme pair, mostly ink-weighted
  (keywords bold/ink, strings `--ink-2`, comments italic `--ink-3`). Low
  chroma, so the mark color stays the strongest signal.

## Evidence & status language

| Concept | Visual (proposal) |
|---|---|
| Observed claim | Sidenote marker ● (filled) + source label ("From the PR description") + the quote |
| Inferred claim | Marker ○ (hollow) + "Inferred from `file.ts`" + reasoning |
| Uncertain claim | Dotted underline on the sentence + marker ◌ + "Uncertain" |
| Added (diagram/code) | ink + mark-colored stroke or label |
| Removed | `--before` ghost, struck through |
| Failing (problem diagrams) | a mark-colored ✕ glyph on the edge or node, typographic, not an icon set |
| Meaningful vs. other | The main story has no labels (it *is* the story). Other Changes is set like an **appendix or ledger**: smaller type, tabular columns, counts |

## Motion

- Tokens: `--dur-1: 140ms` (micro), `--dur-2: 240ms` (UI),
  `--dur-3: 420ms` (scene), `--dur-4: 700ms` (diagram morph);
  `--ease-out: cubic-bezier(.2,0,0,1)`, `--ease-in-out: cubic-bezier(.6,0,.2,1)`.
- Patterns:
  - **Focus pull:** an excerpt scrolls into place, unrelated lines fade to
    `--ink-3`, and emphasized lines get `--mark-wash` (staggered 30 ms per
    line, max 8).
  - **Reference flight:** clicking an inline `{{ref}}` animates its label
    toward the code stage (shared-element / View Transitions).
  - **Morph:** before→after diagrams interpolate shared nodes. New nodes
    draw in, and removed nodes ghost out.
  - **Chapter turn:** a short cross-fade and a vertical shift (≤ 24 px), not
    slides or carousels.
- `prefers-reduced-motion`: all motion collapses to instant state changes
  or a ≤ 100 ms opacity fade.

## Primitive components (visual only)

Each primitive takes plain props (no fetching) and appears on `/specimen` in
light and dark.

- `ChapterHeading` (numeral, kicker, title, thesis)
- `Prose` (RichText AST renderer: em, strong, code, lists, inline tokens →
  slots)
- `InlineCodeRef` (mono label; hover preview slot; click handler)
- `Sidenote` (anchored to a paragraph or line; collapses inline on narrow
  screens)
- `EvidenceMarker` + `EvidenceNote`
- `CodeExcerpt` (visual shell: gutter, line numbers, per-line states
  `normal|dim|emphasis|added|removed`, annotation slots). Highlighting
  itself is in Epic 11
- `Bridge` ("You now know … / Next: … because …")
- `Ledger` (appendix-style table: category, count, files, lines, expandable
  rows)
- `Rule`, `Kbd`, `Caption`, `Figure` (figure numbering "Fig. 3")
- `QuietInput` (single-line, underline-style input for questions; Epic 12)
- `ProgressNarration` (typographic progress for generation: completed
  steps in ink, current step in mark, upcoming in `--ink-3`)
- `ModeSwitch` (Story ⇄ Diff, typographic segmented control)
- Focus-ring style (visible, accent-colored, 2 px offset)

## Important design decisions

- **D8.1** CSS Modules + CSS custom properties for tokens. **No Tailwind,
  no shadcn.** No component library that brings its own look. Headless
  primitives (e.g. Radix/Ariakit for popover/dialog accessibility) are
  allowed if fully restyled.
- **D8.2** Story mode avoids green/red. Diff mode keeps diff conventions.
- **D8.3** Self-hosted fonts. No external font CDNs.
- **D8.4** Light and dark are both first-class. The default follows the OS.
- **D8.5** Desktop-first, wide-screen (≥ 1280 px) primary. A tablet and
  phone reading mode collapses sidenotes inline and stacks the stage below
  the prose.
- **D8.6** Icons: almost none. Where unavoidable (close, expand, external
  link), use a small custom stroke set that matches the type weight.

## Dependencies

- Upstream: Epic 01 (principles, evidence model).
- Downstream: Epic 09, 10, 11, 12, 15 consume tokens and primitives.

## Risks / open questions

- "Editorial" can drift into "slow and precious". Validate with real code
  density: long identifiers, 120-column lines, many files.
- Serif body text for a developer audience may divide opinion. Test early
  with 3–5 developers. Keep a sans fallback theme token-swappable.
- Desaturated diff colors must still be distinguishable for color-blind
  users. Add +/− glyphs and patterns, not color alone.
- Agents tend to fall back to generic styles. The anti-pattern list and the
  specimen page are the guardrails. Do UI reviews against this file.

## Themes (2026-10-04, owner)

Beyond the day/night editions there are 13 more themes, each with its own colors and its own serif/sans/mono trio (all open fonts, self-hosted). The editorial rules still hold (one accent, no cards or gradients); the accent of each theme comes from its source palette. Contrast is enforced for every theme (see the decision log). The theme menu in the top bar previews each theme in its own colors, and in its own fonts while an entry is hovered or focused (opening the menu loads no font).

Non-text tokens (2026-10-04): `--focus` is the accent nudged to 3:1 on `--paper` and `--paper-2` (every focus ring uses it); `--mark-ui` is the accent nudged to 3:1 on every code background — the add/del tints and the active wash included — for markers drawn on code (note numbers, the active line's edge), with `--on-mark-ui` (4.5:1) for text on it. Themes whose accent already reads keep it unchanged; Ayu Light, Solarized Dark and Monokai are nudged.

## Library cards and badges (2026-10-04, owner override)

The owner asked for the home page's "Your stories" to be **cards with
badges** (the repository, the change). This is a deliberate exception to
"rules, not cards" and "no pills", limited to the library (home page):

- Cards are flat: `--paper-2` (reference stories: transparent) with one
  `--rule` hairline border and a 4 px radius. No gradients, no shadows; hover
  darkens the border to `--ink-3` and underlines the headline in `--mark`;
  keyboard focus rings the whole card (`--focus`).
- A card is a single link (the headline, stretched over the card), so it has
  one tab stop and its accessible name is the headline. The badges, the
  status and the models line sit above that link, so their tooltips (full
  path, served model and effort) show and their text can be selected.
- Badges are small sans text with a `--rule` border on `--paper` (the
  repository) or plain mono text (the change). Status is a bordered label:
  quiet for complete, `--mark` for partial, `--diff-del-ink` with ✕ for
  failed, dashed for a story being told. Partial and failed cards also carry
  a 2 px top rule in the same color.
- Repository filters are toggle buttons (genuinely selectable filters, which
  the anti-pattern list allows); with more than six repositories they become
  a select.
- Only theme tokens; every text/background pair is one `themeVars()` already
  checks, so the library stays AA in all 15 themes (axe runs per theme in
  `e2e/library*.spec.ts`).

## TODO

### Foundations
- [x] Choose and license-check the three typefaces (narrative serif,
      structural sans, mono). Produce 2 candidate pairings on a test page
      with real story text and code, then pick one
      _Newsreader / Instrument Sans / JetBrains Mono (all SIL OFL 1.1). Picked directly; no A/B page_
- [x] Self-host the fonts (WOFF2, subset, `font-display: swap`) and add
      preloads
      _Fontsource variable WOFF2 (`font-display: swap`)_
- [ ] Preload the body serif and UI sans
- [x] Define the type scale (sizes, line-heights, letter-spacing, weights)
      for desktop and mobile
      _`tokens.css`; headline sizes clamp on narrow screens_
- [x] Define spacing scale and grid: reading column, margin/sidenote column,
      stage column, gutters, max widths
      _`--s-1…9`, `--measure`, three-column grid in `StoryPage.module.css`_
- [x] Focus and marker tokens: `--focus` (3:1 on the page), `--mark-ui`
      (3:1 on every code row), `--on-mark-ui` (4.5:1 on it); `themes.test.ts`
      checks all 15 themes
- [x] Theme menu as a menu (2026-10-04): roving focus (↑ ↓ Home End, ← →
      between columns, type-ahead), Enter/Space choose, Escape/Tab/focus
      leaving close and focus returns to the trigger, keys don't reach the
      story; checked is ✓ + weight, focus is a 2 px `--focus` ring at 2 px;
      two columns from 900 px; a switch waits (≤ 300 ms) for the new theme's
      fonts so the page lays out once; on a 320-px phone a long name in the
      trigger ends in … instead of widening the top bar
- [x] Color tokens for light and dark, with a contrast check script
      (WCAG AA/AAA where specified)
      _Contrast is enforced by axe in the e2e suite (both themes). 2026-10-03: `--ink-3` raised to ≥ 4.5:1 on paper and diff rows_
- [x] Shiki themes (light/dark) matching the palette, including the
      dim and emphasis treatments
      _`himyc-day` / `himyc-night` in `code/highlight.ts`, dual CSS vars_
- [x] Motion tokens and a `useReducedMotion`-aware motion helper
      _Reduced motion collapses the duration tokens in CSS; no JS helper needed yet_
- [x] Write `apps/web/src/design/tokens.css`, `typography.css` and
      `motion.ts`
      _`tokens.css` + `base.css`; no separate `typography.css`/`motion.ts` needed_

### Primitives (each with a specimen entry, light and dark)
- [x] `ChapterHeading`
- [x] `Prose` (RichText AST renderer, with tokens rendered via slots)
      _`richtext/RichText.tsx`_
- [x] `InlineCodeRef`
- [ ] `Sidenote` (wide: margin; narrow: inline collapsible)
- [x] `EvidenceMarker` / `EvidenceNote` (three levels)
      _Notes open below the paragraph (not a margin sidenote)_
- [x] `CodeExcerpt` visual shell (line states, gutter marks, annotations)
- [x] `Bridge`
- [x] `Ledger`
      _A list of disclosure rows (not an ARIA table)_
- [ ] `Figure` / `Caption` (with figure numbering)
- [x] `QuietInput`
      _The home page's story input_
- [x] `ProgressNarration`
      _`run/RunningStory.tsx`_
- [x] `ModeSwitch`
      _Story · Diff in the top bar_
- [x] `Rule`, `Kbd`, focus styles, link styles
- [ ] Minimal custom icon set (close, expand/collapse, external, arrow)

### Specimen & guardrails
- [ ] `/specimen` route showing all primitives, the type scale and the
      color tokens, in both themes, with real-looking content (from the
      Epic 03 fixtures)
      _color, type, evidence, code exhibit, diagram, before → after, diff; not every primitive yet_
- [ ] Design review checklist (anti-patterns, contrast, reduced motion,
      keyboard focus) in `docs/design-review.md`
- [ ] Visual regression snapshots of `/specimen` (Playwright, Epic 14)

### Validation
- [ ] Show a static mock of one fixture story (Problem + one Concept) to
      3–5 developers. Record reactions to the serif body, density and
      evidence markers. Adjust

## Definition of done

- Tokens and primitives exist, are documented on `/specimen`, pass contrast
  checks, and respect reduced motion.
- A UI agent can build Epic 09–12 screens using only these primitives and
  tokens.
