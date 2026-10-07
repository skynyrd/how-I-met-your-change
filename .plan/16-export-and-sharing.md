# Epic 16 — Library, Export & Sharing

> Status: DRAFT. Decided by **Q7** (local library + self-contained HTML
> export).

## Purpose

Make stories durable and shareable without a server:
1. A **local library**: every generated story is kept, browsable, reopens
   instantly, and can be regenerated with another model.
2. **Export**: one self-contained `.html` file that a teammate can open
   offline in any browser and read the full story, including diagrams, code
   excerpts, the raw diff, Other Changes and saved Q&A, with the same
   design.

## Scope

In scope:
- Library index, listing, search/filter, delete, regenerate
- A static "reader" build of the web app that renders from embedded data
- Export bundling: story + diff bundle + needed file contents + saved Q&A +
  precomputed highlighting and diagram layouts + fonts, all inlined
- Export options (what to include) and privacy warnings
- Exported pages in watched folders: the home page lists the offline pages
  in folders the user chooses and opens one in the default browser (D16.7;
  replaces importing a page back into the library)

Out of scope: hosting or link-sharing services, live Q&A inside exported
files (exports are read-only; no model access, no secrets), and
collaboration.

## Important design decisions

- **D16.1** Export uses a **reader build** of `apps/web`: the same
  components with a `StaticDataSource` instead of the API client. No
  separate renderer to keep in sync. This relies on Epic 02 D2.2 (the UI is
  a pure renderer of story + diff bundle).
- **D16.2** One HTML file: JS, CSS, fonts (WOFF2 as base64), the story JSON,
  the diff bundle, and the file excerpts needed by refs and "expand context"
  windows. A `<script type="application/json">` block holds the data, so no
  network requests are made (CSP `default-src 'none'` plus inline hashes).
- **D16.3** Highlighting and diagram layout are **precomputed at export**
  (Shiki tokens, ELK positions), so the file doesn't need to ship grammars,
  workers or the layout engine. This keeps it small: the target is under
  3 MB for a medium PR.
- **D16.4** Full-file contents are *not* included by default: only the hunks
  plus ±N context lines and the ref windows. An "include full files" option
  is available (bigger file, more code shared).
- **D16.5** Export shows a **privacy summary** before writing: the repo
  (private?), the number of files/lines of code included, whether Q&A is
  included, and "Anyone with this file can read this code."
- **D16.6** The library stores stories by `storyId` with an index (title,
  repo, source kind, date, status, profile, size). It's backed by the
  existing `stories/` directory (Epic 02). No database.
- **D16.7** (owner, 2026-10-07) Exported pages are **listed, not
  imported**. The user picks folders to watch (Settings, `himyc settings
  --watch`); the home page lists the pages himyc exported that sit directly
  in them, and a click asks the engine to open the file with the system's
  default app, like a double-click. Each page keeps its own reader, so
  pages from any version open and no schema migration is needed; nothing is
  copied into the library, so there are no duplicate ids. The engine reads
  only `.html` files in watched folders (a 4 KB head check for the
  generator line first), caches one card per file in `pages-index.json`, and
  opens a page only by the id it listed, after checking the file is still a
  page from himyc in a watched folder. It never serves the page from its own
  origin: the page would share the tab's launch token.

## Dependencies

- Upstream: Epic 02 (store, web shell), Epic 03 (schema; an export
  envelope schema), Epic 09/10/11 (components must work with static data
  and precomputed tokens/layouts), Epic 12 (saved threads), Epic 13
  (privacy copy).
- Downstream: Epic 15 (library on the home page, export button, release
  docs).

## Risks / open questions

- Components that assume live APIs (file fetching, SSE) need clean
  data-source abstractions early. Raise this in Epic 09/11 reviews now, not
  at export time.
- Export size for large PRs. Mitigations: exclude Other-Changes diffs by
  default above a threshold, and gzip+base64 the data blob
  (`DecompressionStream`) if needed.
- Old exports opened in future versions don't matter (each file carries its
  own renderer). Importing old exports would need schema migration (Epic 03
  D3.7); D16.7 lists and opens them instead.

## TODO

### Library
- [x] Library index (`stories/index.json`), maintained atomically on story
      create, update and delete
      _`@himyc/store`: one card per story (`libraryItem()` in `@himyc/schema`), valid while
      story.json's mtime+size is unchanged; stories saved by older versions are read once and
      added; a damaged index is rebuilt. Only the index is read while nothing changed.
      Cards are rebuilt when `LIBRARY_CARD_VERSION` changes; unreadable stories are remembered
      (as `null`) so they aren't re-read on every listing._
- [x] `GET /api/stories` (list, filters: repo, source kind, status) and
      `DELETE /api/stories/:id`
      _Cards carry repo, source kind + label, change and story dates, status, models (served
      model, effort), files/steps/warnings; stories being told are listed first (with `jobId`).
      Filtering happens in the reader (repository, headline words), not on the server.
      DELETE is token-protected like every `/api` route and refuses (409) while a story is
      being told._
- [x] Home page cards (with Epic 15): headline, repository badge, PR/commit/branch/range,
      dates, status (partial/failed/running distinct), models with versions, counts; the
      card opens the story; filter by repository and headline; delete with a confirmation
      _While a story is being told the page looks again every 4 s, so its card becomes the
      finished story without a reload._
- [ ] Regenerate a story with another profile from its card
- [ ] Server-side filters/paging, if libraries grow to hundreds of stories
- [ ] "Regenerate" creates a new story version linked to the previous one,
      and shows both in the library

### Static reader build
- [x] `DataSource` interface in `apps/web` (story, diff bundle, file
      windows, Q&A threads, highlight tokens, diagram layouts), with
      `ApiDataSource` and `StaticDataSource` implementations
      _2026-10-04: `StaticDataSource` (data/source.ts) reads and validates the embedded `ExportEnvelope`; saved answers via `savedAnswers(stepId)`, tokens and layouts are installed into code/highlight.ts and diagram/layout.ts at start_
- [x] Make highlighting and diagram components accept precomputed
      tokens/layouts (skip workers when present)
      _`installPrecomputedTokens` (per-line lookup, survives dedenting) and `installPrecomputedLayouts`; misses fall back to plain code and a simple layered layout (diagram/fallback.ts) — never Shiki or ELK_
- [x] Vite "reader" build target: a single-file bundle (inline JS/CSS, base64
      fonts), with no Q&A input, settings or library UI
      _`vite.export.config.ts` → `dist/export/reader.html` (≈ 500 KB): one inline module script with its CSP hash, inline CSS, Shiki and ELK aliased to stubs, in-memory routing (story + Diff mode), no library; part of `pnpm build:web` and of the CLI's stale-reader rebuild; served by the engine at `/export/reader.html`_
- [x] Read-only Q&A rendering (saved threads appear inline, marked "saved
      question")
      _under their step as "Saved questions"; no input_

### Export
- [x] `POST /api/stories/:id/export` with options `{includeFullFiles,
      includeOtherDiffs, includeQA}` → the HTML file (download in the UI;
      `himyc export <storyId> -o file.html` in the CLI)
      _2026-10-04: the reader builds the offline page itself (it precomputes highlighting and layouts with its own code) and downloads it via Blob; `GET /api/stories/:id/export?format=md|json|html&qa=0|1` serves Markdown, `{story, bundle}` and a plain offline page; `himyc export <id | story.json | page.html> --format html|md|json -o <file> [--no-qa]`. Only `includeQA` exists so far (see below)_
- [x] Precompute Shiki tokens for every rendered range (both themes) and
      ELK layouts for every diagram
      _one semantic token set serves every theme (colors are CSS variables); every hunk, both sides, highlighted as a block, stored per line_
- [x] Assemble the export envelope (`{schemaVersion, exportedAt,
      appVersion, story, diffBundle, fileWindows, qa, tokens, layouts}`),
      validated by an Epic 03 schema
      _`ExportEnvelope` in packages/schema/src/export.ts (`{kind, formatVersion, exportedAt, exportedBy, story, bundle, answers, theme, tokens, layouts}`; context windows travel in the bundle); JSON in `<script type="application/json">`, gzip + base64 above 256 KB_
- [x] Privacy summary dialog before export (D16.5)
      _for every format: repository, change, changed/unchanged files and lines of code, saved questions (opt out), theme, file name, "Anyone with this file can read this code."_
- [x] Exported file metadata (title, Open Graph-free, `noindex`) and a
      footer: "Generated with How I Met Your Change · model · date"
      _footer names the models with versions (`modelLabel`)_
- [x] Markdown export (owner, 2026-10-04): headline, problem, solution, each
      step with its notes under fenced `diff` snippets, Mermaid diagrams, the
      seven answers, other changes as a table, claims as footnotes, saved
      questions, provenance with model versions (packages/export)
      _review: fits GitHub's 65,536-character PR description (a 181-file change was 640 KB): the whole story when it fits, else as many snippets per step as fit (the notes' code always shows) and a by-file list of the rest; inline code is never rewritten_
- [x] Review fixes (2026-10-04): file names and summaries name the resolved
      commit (`bovi-39fb74b`, not `bovi-head`); fonts with a `.woff` fallback
      (Nord, Gruvbox, Tokyo Night, Rosé Pine) are inlined without it, so no
      theme's page asks for a file outside itself; keys typed in the Export
      menu or dialog no longer move the story behind them (`d` left the page
      mid-export); the menu opens leftwards near the right edge; tokens are
      keyed by the inventory's language and lines like `constructor` keep
      their colors; an "Offline copy" mark where the Export menu sits
- [x] Review round 2 (2026-10-04): Markdown that always fits — below the
      snippet levels the noted lines ±2, then the notes as `path:line — note`
      bullets with no code, then the first notes per step ("…and N more
      notes"); `markdownInfo()` gives `{markdown, length, limit, fits, level}`
      and the colophon says "fits a pull request description" only when true,
      else states the length (tested with a 150-block story noted on every
      block and a 266-block one; bovi: 58,416 characters)
      _PR-description shape: "In short" (the seven answers) after the source
      line, each step's code in `<details>`, `answered by` with the served
      model's version, `<` escaped in questions, answers' headings demoted;
      writing models before sorting models in the Markdown and the offline
      page ("written by Opus 5.5, changes sorted by Haiku 4.5"), "through
      Claude Code" without "your"_
- [x] Offline page header (2026-10-04): "Offline copy · exported …" is a button
      opening a small rule-framed note (Escape, outside click or tap close it);
      the story route no longer ends in a notice, so the full-window reader
      doesn't scroll; just "Offline copy" below 600 px. Export status
      "Downloading <file> (size)" sits under the button (absolutely positioned,
      role=status, ~6 s), so the button never moves
- [x] Export dialog copy (2026-10-04): Markdown measured on open ("58,416
      characters · fits a pull request description" / "…k characters — longer
      than a GitHub PR description allows (65,536)"), ", and excerpts of N
      unchanged files", story data says "Saved questions: Not included" and
      "Also: the repository's path on this computer, author names and emails,
      cost estimates"; "Opens as" names the theme on screen; the dialog starts
      at its title; built-in examples say Markdown is only for stories himyc told
- [x] Privacy: the offline page's envelope (reader and engine/CLI) carries
      `shareableStory()` — the repository's folder name instead of its path,
      authors' names without their emails, no cost estimates or token counts;
      still a valid ChangeStory
- [x] Offline Back/Forward: entering Diff mode pushes `#diff`; Back returns to
      the story at the same step
- [x] `himyc export` prints the privacy summary first and asks in a terminal
      (unless `--yes`), warns when `-o`'s extension names another format,
      accepts unique id prefixes, formats numbers, embeds the house fonts from
      the built reader (`houseFontCss`, sharing `inlineFontRule` and the
      font-face parsing with the reader through `@himyc/schema`)
- [x] The engine's `GET /api/stories/:id/export?format=html` passes
      `houseFontCss(webRoot)` too
- [ ] Markdown: link refs to GitHub blob lines for GitHub sources (optional)
- [ ] Export options: leave out Other-Changes diffs above a size threshold;
      "include full files" (needs file contents in the bundle)
- [ ] Offline pages from `himyc export` / the engine have plain code: precompute
      highlighting there too (Shiki in Node) to match the reader's export
- [x] Offline page: only the exported theme's fonts are embedded; other themes
      fall back to system fonts
      _2026-10-04: its Theme menu offers only the themes set in the embedded
      fonts (a Paper export: Auto, Paper, Ink); the choice is kept per story
      (`himyc-theme:<story id>`), the exported theme applies only without one_
- [ ] Markdown in the browser for fixture stories (today it needs the engine:
      apps/web may import only @himyc/schema; move `storyToMarkdown` there or
      render it in the reader)

### Exported pages in watched folders (D16.7, replaces import)
- [x] Watched folders in `settings.json` (`exportFolders`): the Settings
      page card "Exported pages" (Browse… walks the folders in a dialog that
      opens in Downloads — the New story page's folder browser, now the
      shared `FolderBrowser` — or type a path; stop watching), `himyc
      settings --watch/--unwatch <folder>`, `PUT /api/settings
      {exportFolders}`; a new folder must exist, a saved one is kept while it
      is gone (a drive may come back); at most 20
- [x] `GET /api/pages`: the pages in the watched folders, newest first, as
      library cards (`exportPageCard()`: in full for this version, headline,
      repository, change and dates for pages from other versions), each file
      read once while its mtime+size are unchanged (`pages-index.json`);
      unreadable folders are reported; Downloads is offered while no folder
      is watched
- [x] `POST /api/pages/:id/open`: opens the file with `open` / `xdg-open` /
      `explorer.exe` (no shell), only for an id from the listing whose file is
      still a page from himyc in a watched folder (404 otherwise)
- [x] Home page section "Exported pages" below the library: cards like the
      library's (badges, headline, file name and size, counts, export date,
      folder), the headline opens the page, "In your library" when the story
      is there too; "Watch Downloads" while no folder is watched
- [ ] Watch subfolders too, if exports end up organised in folders
- [ ] Drop an exported `.html` onto the home page to copy it into a watched
      folder

### Tests
- [ ] Export of every fixture story opens in Playwright **with network
      disabled** and passes the same e2e navigation tests as the live app
      _e2e/export.spec.ts: the retry-idempotency fixture and an engine story (with a saved question) open from file:// with every request refused — stepper, diff blocks, notes, highlighting, diagrams, other changes, Diff mode, axe; not yet every fixture or the full navigation suite_
- [x] Size budget test (medium fixture < 3 MB)
      _retry-idempotency with fonts and tokens: ≈ 1.1 MB_
- [x] CSP test: no external requests and no `eval`
      _no requests, no `securitypolicyviolation` events, no console errors; Zod runs jitless in the page so it never probes `new Function`_

## Definition of done

- Any story in the library exports to a single HTML file that renders
  identically offline, includes saved Q&A, and warns clearly about the code
  it contains.
