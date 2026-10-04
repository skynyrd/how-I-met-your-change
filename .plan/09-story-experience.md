# Epic 09 — Story Experience (the walkthrough UI)

> Status: DECIDED. Q6 → **chapters + scrollytelling**. It is built against
> **fixtures** (Epic 03), so it can start before the pipeline exists. All
> data access goes through the `DataSource` abstraction (Epic 02), so the
> same components render inside exported HTML files (Epic 16).

## Purpose

Render a `ChangeStory` as an interactive narrative. The reader always knows
**where they are, what they just learned, and why the next thing matters**.
The flow is problem → solution → concepts → synthesis → other changes. The
code shows up as evidence, at the right moment.

## Scope

In scope:
- Story page structure: title card, chapters, concept steps, synthesis,
  Other Changes
- Navigation model, chapter rail, keyboard navigation, deep links
- Scene layouts for each `PresentationDirective.layout`
- Evidence rendering (sidenotes) and inline references
- Progressive rendering while the story is being generated
- The Other Changes appendix and its expansion to diffs (uses Epic 11
  components)
- Story ⇄ Diff mode switching (entry points; the diff viewer itself is
  Epic 11)
- Hooks for the questions UI (Epic 12) and diagrams (Epic 10)

Out of scope: visual primitives (08), diagram rendering internals (10),
code highlighting and the diff viewer (11), the Q&A backend (12).

## Navigation model (decided, Q6): "chapters + scrollytelling"

- The story is **one continuous document**, divided into chapters
  (`01 Problem`, `02 Solution`, `03…` concepts, `How it fits together`,
  `Other changes`).
- Within a chapter, the reader **scrolls through steps**. The **stage**
  (the code or diagram on the right) is sticky and updates as the prose
  steps pass a reading line, as in NYT/Pudding-style scrollytelling.
- A thin **chapter rail** in the left margin shows numerals and titles,
  with state: read (ink), current (mark), unread (`--ink-3`).
- **Keyboard:** `j`/`k` or `↓`/`↑` go to the next or previous step, `]`/`[`
  to the next or previous chapter, `d` toggles Story ⇄ Diff, `/` or `?`
  asks a question about the current step, `o` goes to Other Changes, and
  `Esc` closes overlays.
- The URL reflects position (`/s/:id#c3/step2`), so it can be reloaded,
  shared locally and used with browser back.

Alternatives considered and rejected (kept for reference):
- **Paged scenes:** one full-viewport scene at a time, advanced with
  arrows. Most "exhibition-like", but it fights long code and native
  scrolling.
- **Pure long-form:** no sticky stage; code is inline between paragraphs.
  Simplest and great on mobile, but it loses the "focus pull" effect.

On narrow screens (< 1024 px), the recommended model falls back to pure
long-form automatically.

## Page anatomy (wide screen)

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ How I Met Your Change      org/repo · #482 "Retry 3DS payments"     Story ⇄ Diff │
├───────┬──────────────────────────────────────┬───────────────────────────────────┤
│ 01 ●  │ 03 · THE NEW MODEL                   │  STAGE (sticky)                   │
│ 02 ●  │ Introducing idempotency keys         │  src/payment/PaymentService.ts    │
│ 03 ◐  │                                      │   40   async charge(order) {      │
│ 04    │ Before this change, a retry could    │   41 ▍  const key = idempotency…  │
│ 05    │ charge the card twice.¹ The new      │   42 ▍  const res = await stri…   │
│ 06    │ `idempotencyKey()` derives a stable  │   43    …                         │
│       │ key from the order…                  │        └ derived from order.id    │
│ ──    │                                      │                                   │
│ Other │ ¹ ○ Inferred from the removed        │                                   │
│       │   retry loop in Worker.ts:88         │                                   │
│       │                                      │                                   │
│       │ You now know why keys exist.         │                                   │
│       │ Next: where the key is stored, and   │                                   │
│       │ why that's what makes retries safe.  │                                   │
│       │ ─ Ask about this step ______________ │                                   │
└───────┴──────────────────────────────────────┴───────────────────────────────────┘
 rail     reading column (+ sidenotes)            stage: code / diagram / before-after
```

## Story structure

1. **Title card:** `headline` (one sentence), repo, PR/commit, authors,
   date, size. A one-line note on how the story was built ("12 of 31 files
   tell the story · 19 are listed in Other changes"). A quiet "Begin"
   affordance. No hero art.
2. **01 Problem:** headline, the perspective label (e.g. "What users
   experienced"), body blocks, a before-state diagram if any, and evidence
   sidenotes. If `evidenceSummary = undocumented`, show an explicit,
   honest framing line.
3. **02 Solution:** a conceptual explanation and a before → after diagram
   (morph), plus `whyItWorks`.
4. **03…N Concepts:** one chapter per concept in `teachingOrder`. Each has
   a kicker, title, thesis, body, why, a scene layout per directive,
   supporting changes (collapsed list → refs), a bridge, and a question
   affordance.
5. **How it fits together:** the flow diagram (nodes link to concepts), a
   summary, and the **7 answers**, set as a compact Q&A list. Optional
   "check yourself" mode: answers hidden until clicked.
6. **Other changes:** an appendix ledger (category, count, files, lines,
   reason), with rows expanding to file lists and inline diffs (Epic 11).
   Header: "Not part of the story: 19 files · 438 lines". Always present,
   even when empty ("Everything in this change is part of the story").

## Scene layouts (from `PresentationDirective.layout`)

| Layout | Composition |
|---|---|
| `prose-then-excerpt` | Prose steps on the left; the stage shows one excerpt; emphasis changes per step |
| `diagram-then-excerpt` | The stage starts with a diagram; a later step swaps to code (the node → code transition reuses the node's position) |
| `code-stage` | The stage expands to ~70% width; prose shrinks to annotations attached to lines; for "the code is the explanation" moments |
| `before-after-code` | Split stage: old (ghosted, `--before`) and new (ink + mark), aligned by matching lines |
| `ref-tour` | The stage steps through refs in `tourOrder` across files; a breadcrumb shows file transitions; prose steps align with refs |
| `diagram-only` | No code; the diagram fills the stage (rare) |

## Important design decisions

- **D9.1** The UI is a pure function of `ChangeStory` + `DiffBundle` +
  local UI state. It has no knowledge of models or pipelines.
- **D9.2** Each concept is a chapter, and each `Block` and ref transition is
  a *step*. Steps are derived deterministically from the directive, so the
  same story always gives the same steps.
- **D9.3** Progressive rendering. While `status = running`, chapters that
  exist render normally, upcoming chapters show their titles in
  `--ink-3` (from S3/S6 when available), and generation progress is told
  typographically (`ProgressNarration`), never with a spinner wall.
- **D9.4** Inline `{{ref:R5}}` links have three behaviors: hover previews
  the excerpt in a sidenote; click focuses the stage on that ref;
  ⌘/Ctrl-click jumps to Diff mode at that location (Epic 11).
- **D9.5** Reading position and "read" state are stored locally per story
  (so the rail shows progress after a reload).
- **D9.7** Investigation findings (Q8) appear as evidence, not as a
  chapter. Sidenotes like "○ Inferred from how `charge()` worked before
  (Worker.ts:88, unchanged)" link to context files, which open in a
  read-only excerpt marked "unchanged context".
- **D9.8** Components must work with precomputed highlight tokens and
  diagram layouts, so they render in the export reader (Epic 16).
- **D9.6** No modal walls. Overlays (questions, ref previews) are anchored
  and dismissible, and never block scrolling.

## Dependencies

- Upstream: Epic 03 (schema + fixtures), Epic 08 (tokens/primitives),
  Epic 02 (web shell, fixture mode, SSE hook), decision Q6.
- Peer: Epic 10 (`<Diagram>`), Epic 11 (`<CodeStage>`, `<DiffView>`),
  Epic 12 (`<AskThisStep>`, answer rendering).
- Downstream: Epic 14 (e2e/visual tests), Epic 15 (polish).

## Risks / open questions

- Scrollytelling with sticky stages is fragile (scroll jank, focus
  management, deep links). Mitigation: `IntersectionObserver`-based step
  detection, no scroll hijacking, and the native scroll position as source
  of truth.
- Long code excerpts on the stage. The stage must scroll internally while
  staying sticky. Test with 200-line refs.
- Accessibility of a two-column narrative. Screen readers should get a
  linear reading order (prose → excerpt) with proper landmarks. The stage
  is `aria-hidden` mirroring only when an inline equivalent exists.
- Very small stories (1 concept) shouldn't feel empty. Apply the
  scale-down layout from Epic 01/07.

## Revision 2026-10-04 (owner)

The scrolling article was replaced by a **horizontal stepper**: one step at a time, the change shown as git-diff blocks (before | after) with numbered tooltips on the after side, ordered as a walkthrough. Items below that describe the scrolling layout (sticky stage, rail, reading line, scene layouts) are superseded; their checkmarks record what existed before the revision. New follow-ups:

- [x] Persist the current step and note per story (local)
      _In the address (`#c-C3/2`) and in this tab's session (`himyc-place:<basePath>`); not across browser restarts_
- [ ] Render chapters as they arrive while a story is generated
- [ ] Expand context around a hunk inside a step
- [ ] A `?` overlay listing the keys

## Revision 2026-10-04 (owner feedback on a real story)

After reading a large real commit (Kotlin, Dart, proto) the owner asked for the whole page, panes that scroll on their own, a note on every block and roomier code:

- [x] The story uses the full window width (no 92rem cap); on wide screens the code pane gets most of it
      _Gutters only; `--gutter` grows on very wide screens_
- [x] From 1100 px wide (and ≥ 560 px tall) a step is two panes filling the window between stepper and pager; the explanation and the code scroll independently (`overscroll-behavior: contain`), the page itself does not scroll
- [x] A draggable divider between the panes (`role=separator`, arrow keys, Home/End, double-click resets), remembered in `localStorage`
- [x] Moving between notes scrolls the code pane to the note (never the window); the note list follows in its own pane
- [x] Every changed block has a note: blocks the model did not annotate get their change's one-line summary (`classification[unit].summary`), marked as a summary (hollow marker, "Summary of this change")
- [x] Notes are numbered in reading order (top to bottom through the blocks), so Next walks down the page
- [x] Compact header: dateline + export slot on one row, a one-line headline; warnings fold into "N notes about this story"
- [x] Steps without code read at a capped measure; Big picture keeps the diagram wide and the answers at a reading width
- [x] The provenance line names the models with versions and effort ("Written by Opus 5.5 (xhigh) · sorted by Haiku 4.5")
- [x] References in the text: hover marks their lines, click opens their note or scrolls the code to them
- [x] Review fixes: moving between notes re-renders only the blocks it touches (memoized blocks and lines; ~100 ms → under a frame on an 80-block step); the diff layout is guessed right before the first measure (no split → unified re-render); on a step with > 1200 code lines the divider drags as a guide and the panes follow on release; a remembered width is clamped to 17rem…62% on any window; entering a code step brings the open note into view (code pane only, figures first); the active line is never left under the stuck pane/file headers; the headline is smaller in the two-pane layout so it usually fits one line
- [ ] Visual snapshots of the two-pane layout in a few themes (Epic 14)
- [ ] Collapse long runs of unchanged lines inside a block ("⋯ 40 unchanged lines")
      _Between hunks of one file the continuation header says "⋯ N unchanged lines"; inside a block nothing is collapsed yet_

## Revision 2026-10-04 (reader review: big steps, keyboard, phones)

A review of the reader on the owner's real commit (255 changes; Kotlin services
indented 12–16 spaces, a Dart app, protos) and on synthetic big steps:

- [x] The reader's place: `#<step>/<note>` in the address and the tab's session; a closed note keeps it (→ opens the next, ← the same); after scrolling the code, → / ← open the note in view; Diff and Back return to it
- [x] Auto · Split · Unified, decided per file from measured columns of the code font (split only when ≥ 90% of a file's changed lines fit one row per side and none needs more than two); new and deleted files in one column; an explicit Split gives way below 30 columns; the choice is remembered
- [x] A roomier code pane: ≤ 250 px of chrome at 1280×800 (one-line headline, tighter stepper, pane head, file header and pager; Before/After in the file header row); one divider position for every step
- [x] Big steps: one header per file (later hunks: "⋯ N unchanged lines"), a Files (N) overview, markers that fit three digits, the notes list in its own scroll area, blocks far from view as sized placeholders, `content-visibility` on blocks, far reveals that jump and settle, memoized heads and bodies
- [x] Phones: the notes folded under the explanation (the code comes first), inline code and long names wrap, a compact header, fading stepper edges
- [x] Keyboard and screen readers: focus to the new step's title, back to the marker when a note closes, one polite status line, markers out of the Tab order except the open one, the notes list as one Tab stop, a skip link to the pager, scroll padding under the stuck bars, one banner landmark, a "Keyboard shortcuts on/off" switch, forced-colors rules
- [x] Asking about a note happens under the note; its answers stay there and its row in the list counts them
- [x] Review of the review: the window never scrolls in the two-pane layout (visually hidden labels in a long explanation made it scroll 150 px); after scrolling, → / ← count only notes in view, so reading the explanation above the code on a phone never restarts the walkthrough; the notes list keeps the reader's row whole while rows change height (late fonts, an answer count); crossing between one column and two panes keeps the open note in view; a wrapped file path keeps the file's name whole; long inline code wraps at member accesses, brackets, commas and slashes before anywhere; a focused marker gets a square ring (pressed stays round); a new step's title takes the focus without a ring; panes are Tab stops only where they scroll
- [ ] Mount far blocks in the background while idle (find-in-page sees only drawn blocks today)
- [x] Integration review: the story header names the repository by libraryRepo() (a folder with a space was cut), long names end in "…" with the path as tooltip, the dateline has no dangling separators and Export shares its last row on a phone; a hash naming another note of the same step opens it in view; the notes list no longer traps the wheel; the Other changes step has one left edge and room for long paths; the note's Ask box fits a phone; every page sets its tab title
- [x] Compress deep indentation on phones (Kotlin indented 16 columns leaves ~20 columns of code at 412 px)
      _≤ 700 px: indentation at half width, slimmer line numbers; wrapped lines start beside their indentation (it is drawn, not typed) and lines longer than the block's columns offer break points, so bovi at 390 px has no empty first rows and no name split (integration, 2026-10-04)_

## TODO

### Structure & routing
- [x] `/s/:storyId` route loads story + diff bundle (API or fixture mode),
      and subscribes to SSE while running
      _`/s/:id` shows `RunningStory` while the engine answers 202, then the story; `/run/:jobId` for stories started in the browser_
- [x] Derive the **step model** from the story:
      `chapters[] → steps[] {id, chapterId, blockRef, stageState}`.
      Unit-test it against fixtures
      _`story/frames.ts` (`planChapter`), tested in `apps/web/test/frames.test.ts`_
- [x] URL ⇄ position sync (`#c3/step2`), with scroll restoration on load
      and back/forward
      _Chapter granularity (`#c-C3`), restored on load_
- [x] Step-level URL sync (`#c-C3/2`)
      _`history.replaceState` on every move (the router's entry state is kept); parsed on load; links and Back/Forward to a step go there_
- [ ] Local persistence of read state and last position per story

### Layout
- [x] Three-column wide layout (rail / reading + sidenotes / stage), with
      responsive collapse to single-column long-form under 1024 px
      _Collapses below 1100 px. Since 2026-10-04: two independently scrolling panes with a divider (see the revision above)_
- [x] Chapter rail with read/current/unread states, hover titles, and
      click to jump
- [x] Sticky stage container with internal scroll and transitions between
      stage states (excerpt → excerpt, excerpt → diagram, etc.)
- [x] Step detection via `IntersectionObserver` and a reading line; no
      scroll hijacking
      _`useActiveStep` (reading line at ~40%)_

### Chapters
- [x] Title card (headline, meta, story-vs-other summary line, begin
      affordance)
- [x] Problem chapter, including the perspective label and the
      undocumented-evidence framing
      _Ends with "Who it affected" (with its evidence marker)_
- [x] Solution chapter, with the before → after diagram slot (Epic 10)
- [x] Concept chapter template: kicker, title, thesis, body blocks, why,
      supporting changes (collapsible list of refs with one-line
      summaries), bridge, question slot (Epic 12)
      _The question slot waits on Epic 12_
- [x] Synthesis chapter: flow diagram slot, summary, 7 answers, optional
      "check yourself" toggle
- [x] Other Changes appendix: ledger, row expansion → file list → inline
      diff (Epic 11 `<DiffView>`), and a "why it's here" reason per row
- [ ] Empty and scale-down states (no meaningful changes; single concept)

### Scenes
- [x] `prose-then-excerpt`
- [x] `diagram-then-excerpt`
      _Diagram blocks take the stage via the generic flow planner_
- [x] `code-stage` (expanded stage with line-anchored annotations)
- [x] `before-after-code`
- [x] `ref-tour` (file breadcrumb, cross-file transitions)
      _Per-block ref frames; the file breadcrumb is not built yet_
- [x] `diagram-only`
      _Generic flow planner_

### Inline behaviors
- [x] RichText token renderers: `{{ref}}` (hover preview, click focus,
      mod-click → Diff), `{{concept}}` (link to chapter), `{{claim}}`
      (evidence marker → sidenote)
- [x] Evidence sidenotes (observed: quote + source link; inferred:
      reasoning + ref; uncertain: dotted underline)
      _Rendered below the paragraph_
- [ ] Bridges ("You now know … / Next …") at chapter ends; "Previously …"
      recap line at chapter starts (from the previous bridge)
      _"learned" and "next" lines done; the "Previously …" recap is not_

### Progressive generation UX
- [ ] Running state: `ProgressNarration` at the top (stages as sentences),
      chapters appearing as they are delivered, and placeholders using
      known titles
      _stage sentences, tool reads, the headline and chapter titles as placeholders once known; chapters don't render until the story is complete_
- [ ] Partial/failed states: per-chapter fallbacks and warnings, using the
      error copy from Epic 15

### Context files & export readiness
- [x] Render refs to context files (`X` IDs) as "unchanged context"
      excerpts (a distinct, quieter treatment; not in Diff mode's changed
      list)
      _Labelled "unchanged"; no Diff link_
- [ ] Verify every story component works through `FixtureDataSource` and
      with precomputed tokens/layouts (Epic 16 reader)
- [x] An "Export" entry point in the story header (Epic 16)

### Mode switch & keyboard
- [ ] Story ⇄ Diff switch (keeps context: the current concept's first
      ref becomes the diff scroll target)
      _The way back keeps the step and the note (address, session, `{from: 'story'}` router state); the Diff page does not scroll to the current note's file yet_
- [ ] Keyboard map and a `?` help overlay. All interactive elements are
      reachable by Tab, with visible focus

### Tests (with Epic 14)
- [x] Component tests for step derivation and each scene with fixtures
- [x] Playwright: navigate a fixture story end to end with the keyboard
      only. Deep link reload. Story → Diff → Story keeps position
      _`apps/web/e2e/story.spec.ts`, `reader.spec.ts`: keyboard, deep link to a note, Story → Diff → Story (d then d, d then Back) back at the same note_
- [ ] Visual snapshots for each scene, light and dark
- [x] axe accessibility checks on the story page
      _`apps/web/e2e/a11y.spec.ts`: home, both stories, diff; light and dark_

## Definition of done

- All fixture stories render completely, in both themes, with every layout,
  using keyboard-only navigation, with deep links and progressive rendering
  working against a fake SSE stream.
- A first-time reader (hallway test, 3 people) can say where they are and
  what comes next at any point.
