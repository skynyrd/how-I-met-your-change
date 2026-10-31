# Epic 11 — Code Stage & Diff Explorer

> Status: DRAFT. No open decisions block this epic. Build it against
> fixture inventories and stories (Epic 03).

## Purpose

Provide the two ways of seeing code:

1. **Code Stage** (Story mode): focused, highlighted excerpts with dimmed
   surroundings, annotations, before/after views and cross-file tours.
   Code as evidence.
2. **Diff Explorer** (Diff mode): a familiar, GitHub-style full diff. It is
   **connected to the story**: every changed region knows which concept or
   other-changes group it belongs to, and every story reference can jump
   straight to it.

## Scope

In scope:
- Syntax highlighting pipeline (Shiki in a worker) with the Epic 08 themes
- `<CodeExcerpt>` / `<CodeStage>`: line states, emphasis, dimming,
  annotations, smooth focus transitions, internal scroll
- `<BeforeAfterCode>`: aligned old/new excerpt for one ref
- `<RefTour>` support (file breadcrumb, cross-file transitions)
- `<DiffView>`: a file tree, unified and split views, collapsed mechanical
  files, expand-context (needs full file content), long-diff virtualization
- Story ↔ Diff linking: gutter concept markers, "part of Concept 3"
  annotations, deep links, "Read in story" from the diff
- Inline diff snippets in the Other Changes appendix

Out of scope: diff parsing (Epic 05) and the story page layout (Epic 09).

## Story ↔ Diff linking model

```
CodeRef R5 ──resolveRef──▶ {path F3, side new, lines 40–52, emphasis 41–42}
     ▲                                     │
     │ "Read in story" (C3 · step 2)       ▼
DiffView line F3.H2.L3 ◀── unitToConcept[U17] = {conceptId: C3, tier: meaningful}
```

- Diff gutter: a thin vertical bar beside every changed line, colored by
  tier (story: mark; supporting: mark at 50%; other: `--ink-3`). Hovering
  the bar shows "Part of **03 · Introducing idempotency keys**" or
  "Other change · formatting".
- File headers in Diff mode show the file's role: `story` (with concept
  numerals, e.g. "03 · 05"), `supporting`, or `other: lockfile`.
- Mechanical files start collapsed, with their reason ("Generated: header
  contains @generated"). One click expands them.
- Deep links: `/s/:id/diff#F3:new:41` (file, side, line) and
  `/s/:id/diff#R5` (a story reference).

## Important design decisions

- **D11.1** Shiki highlighting runs in a Web Worker and produces token
  arrays cached per (file, side, theme). For performance, only the visible
  and excerpt ranges are highlighted first, then the rest.
- **D11.2** Highlight **full files** (old and new) rather than isolated
  hunks, so multi-line constructs (template strings, block comments) are
  tokenized correctly. File contents come from
  `/api/stories/:id/files/:fileId?side=` (Epic 02/04).
- **D11.3** Diff mode defaults to **unified** view (works at all widths),
  with a split toggle on wide screens. The choice is remembered.
- **D11.4** Diff mode keeps GitHub conventions (green/red desaturated, +/−
  glyphs, line numbers on both sides, hunk headers) on purpose: users
  should feel at home. Story mode uses the editorial treatment.
- **D11.5** Virtualize long diffs (by line, with file sections as sticky
  headers). The target is 20k lines at 60 fps scrolling.
- **D11.6** Annotations attach to `LineId`s. On narrow stages they fall
  back to numbered markers with notes below the excerpt.

## Dependencies

- Upstream: Epic 03 (inventory, CodeRef, DiffBundle, fixtures), Epic 08
  (tokens, `CodeExcerpt` shell, Shiki themes), Epic 02 (file-content API).
- Peer: Epic 09 (consumes `<CodeStage>`, `<BeforeAfterCode>` and
  `<DiffView>`; owns routing between modes).

## Risks / open questions

- Shiki cost on huge files. Mitigation: a size cap (e.g. > 1 MB or
  > 20k lines → plain text with a basic tokenizer), lazy loading, and the
  worker.
- Old/new alignment in `before-after-code` when the change is large.
  Fall back to stacked old-then-new with ghosting.
- Binary and image files: show a "binary file changed" row. Image
  before/after previews are a nice later addition.
- Mapping an emphasis range in Story mode to Diff mode when the ref is on
  the old side (deleted lines). Scroll to the hunk and highlight the
  deleted lines.

## TODO

### Highlighting
- [x] Shiki worker: lazy language loading, the Epic 08 themes, token
      output cache keyed by (fileId, side, theme)
      _2026-10-04: `code/highlight.worker.ts` runs Shiki with the Oniguruma (WASM) engine and loads grammars on demand; the newest view is answered first. Tokens carry theme-free classes, so one cache keyed by (language, code) serves every theme. Without a worker (tests) or when it fails, the same `highlightCode` runs on the main thread; the offline page stubs the client out (precomputed tokens only)_
- [x] Token results are committed about 8 blocks per animation frame, newest view first (`code/delivery.ts`), never all at once
- [x] A light token DOM: adjacent tokens of one style are merged (whitespace joins a neighbour), plain tokens are bare text and styled ones carry `syn-*` classes from the global `code/syntax.css`; the code font's bold and italic faces are loaded up front (a late face re-laid out a whole step)
- [x] A language-detection mapping from the inventory language → Shiki
      language ID
- [ ] Plain-text fallback for unsupported or huge files

### Code Stage (Story mode)
- [x] `<CodeExcerpt>`: renders a resolved ref (lines, states,
      emphasis, dim). Built on the Epic 08 shell
- [ ] Focus transitions between refs: scroll within the stage, dim/undim
      animation, emphasis wash stagger (Epic 08 motion)
- [x] Line-anchored annotations (wide: right side with a leader line;
      narrow: numbered markers)
      _Annotations get their own row under the line (both widths). 2026-10-04: the open note is a callout row under its line that pushes the code down (never an overlay), with n of N, ↑/↓ and "Ask about this note"_
- [x] Story diff blocks: split or unified, chosen at the top of the code pane and remembered; unified by default when the pane is narrower than ~800 px (phones included)
- [x] Not cramped: the indentation a block's lines share is stripped (both sides, tabs at tab-size, "indent −N" in the header); wrapped lines hang under their own indent; `<wbr>` at member accesses, brackets, commas and slashes so wrapping prefers token boundaries (`overflow-wrap: anywhere` only as the last resort); a slightly smaller code size and tighter gutters
- [x] The active note's line keeps its add/del tint (accent bar + hairline frame instead of the mark wash)
- [x] Notes on a shared split row read left to right (the removed line before its replacement), so the numbering matches the unified view; two summaries anchored on one line share one note
- [x] A summary note sits on its change's first non-blank line (blank additions are skipped); a changed block whose change has no summary gets a factual note naming only the counts and the file ("Not summarised: +6 −2 lines in `LunchMenuService.kt`.", ≤ 120 characters); step labels are cut at a word boundary, at most 40 characters (2026-10-04)
- [x] Every Shiki-bundled language highlights (dart, proto, scala…), not only a fixed list
- [ ] `<BeforeAfterCode>`: aligned old/new with ghosted removed lines and
      marked added lines. Stacked fallback
      _before/after excerpts side by side (stacked when narrow); no line alignment_
- [ ] `<RefTour>`: file breadcrumb (`PaymentService.ts → Worker.ts →
      schema.sql`) and a cross-file transition
- [ ] Context expansion within the stage ("show 10 more lines above/below")
- [x] File path header with a link to the diff ("Open in diff")
      _`diff ↗`_

### Diff Explorer (Diff mode)
- [x] `/s/:id/diff` route. Layout: file tree (left), diff (center),
      optional context panel (right: the concept summary for the focused
      region)
      _File tree + diff; no context panel yet_
- [x] File tree grouped by directory, with tier marks per file and a
      filter (`All · Story · Supporting · Other`)
      _Grouped by tier (Story · Supporting · Other) with an All · Story · Other filter_
- [ ] Unified view with line numbers, +/− glyphs, hunk headers and
      expandable context between hunks (needs full file content)
      _line numbers, glyphs and hunk headers; no expandable context between hunks_
- [ ] Split view (wide screens), with a toggle and a persisted preference
- [x] Concept gutter bars + hover cards ("Part of 03 · …", "Read in
      story")
      _Gutter bars + a "05 · Concept ↗" label at each unit's first line. 2026-10-04: the label has its own right-hand column on every line (frozen at the right edge while unwrapped lines scroll), so it never covers code; on phones it takes a row under its line_
- [x] Collapsed mechanical files with reasons. Expand on click
- [ ] Renamed/moved/binary/mode-change file rows
- [x] Virtualized rendering for large diffs
      _2026-10-04: no line virtualization — files far from the viewport are skipped with `content-visibility: auto` (height estimated from the line count) and a hunk is highlighted only once it comes near the viewport (one shared IntersectionObserver). bolt's Diff page: ~80 ms of long tasks (was ~330); a 117-file diff: ~110–170 ms (was ~580–700)_
- [x] Deep links (`#F3:new:41`, `#R5`), plus highlight flash on arrival
      _`#ref=R7` with a highlight flash, centered; `#file-F3` (the story's `diff ↗`, the file tree) opens the file even when collapsed and lands it just below the top bar, re-checked each frame while the files around it render; `#F3:new:41` not yet_
- [ ] Keyboard: `n`/`p` next or previous file, `]`/`[` next or previous
      story region, `d` back to Story (to the concept of the focused
      region)
      _2026-10-04: `d` and "← Back to the story" go back in history when the story opened the Diff page (`state.from === "story"`; the story restores its place), else to the story's start; `n`/`p`/`]`/`[` not yet_
- [x] Long lines: a "Wrap lines" toggle (on below a 1600 px window, remembered in `himyc-diff-wrap`); wrapped, a hunk's shared indentation is hidden ("indent −N"), lines hang under their own indent (half width on phones) and lines longer than the code column — at most 60 columns — offer `<wbr>` at member accesses, brackets and commas
      _2026-10-04 (review): the first row's indent is drawn by `text-indent` and the indentation's spaces are kept hidden in the text (they still copy) — a wrap opportunity after leading spaces or an inline box left an empty first row whenever a line's first name did not fit beside its indent (bolt at 1024 px: 12 such lines). The columns that fit are measured by an invisible line in the files' own styles (`ColumnProbe`), so a 1024 px window offers break points from ~44 columns instead of splitting `lowercas|e()`_
- [x] A visually hidden h1 ("Diff of …"); on phones the file list folds away behind "N changed files"

### Other Changes integration
- [x] `<DiffView files=[…] compact>`: an embeddable compact diff for the
      appendix rows (Epic 09)
      _`DiffFile` with `compact`_

### Tests
- [ ] Unit: ref resolution → rendered line states. Alignment algorithm for
      before/after
      _Dedent, wrap points and summary notes are unit-tested (`apps/web/test/codeLayout.test.ts`, `walkthrough.test.ts`)_
- [x] Playwright: story ref click → diff at the correct line; diff gutter
      → "Read in story" → correct concept step
      _`apps/web/e2e/story.spec.ts`_
- [ ] Performance: 20k-line diff scroll test (frame timing budget)
      _2026-10-04: `apps/web/e2e/diff.spec.ts` checks a 117-file synthetic diff (`diff-fixtures.ts`) skips far files and highlights lazily; long-task budgets are measured by hand on the built reader (numbers above)_
- [x] Playwright: the Diff page's deep links, back to the story, wrapping and its h1 (`apps/web/e2e/diff.spec.ts`, `diff.mobile.spec.ts`)
- [ ] Visual snapshots of the excerpt states, before/after, unified,
      split, and collapsed files

## Definition of done

- Every `CodeRef` in the fixtures renders correctly in Story mode and
  deep-links to the exact lines in Diff mode, and back.
- Diff mode feels familiar to a GitHub user and stays smooth on large diffs.
