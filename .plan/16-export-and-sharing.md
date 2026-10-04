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
- An import path: drop an exported file back into the library (optional
  stretch)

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
  own renderer). Importing old exports needs schema migration (Epic 03
  D3.7).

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
- [ ] `DataSource` interface in `apps/web` (story, diff bundle, file
      windows, Q&A threads, highlight tokens, diagram layouts), with
      `ApiDataSource` and `StaticDataSource` implementations
- [ ] Make highlighting and diagram components accept precomputed
      tokens/layouts (skip workers when present)
- [ ] Vite "reader" build target: a single-file bundle (inline JS/CSS, base64
      fonts), with no Q&A input, settings or library UI
- [ ] Read-only Q&A rendering (saved threads appear inline, marked "saved
      question")

### Export
- [ ] `POST /api/stories/:id/export` with options `{includeFullFiles,
      includeOtherDiffs, includeQA}` → the HTML file (download in the UI;
      `himyc export <storyId> -o file.html` in the CLI)
- [ ] Precompute Shiki tokens for every rendered range (both themes) and
      ELK layouts for every diagram
- [ ] Assemble the export envelope (`{schemaVersion, exportedAt,
      appVersion, story, diffBundle, fileWindows, qa, tokens, layouts}`),
      validated by an Epic 03 schema
- [ ] Privacy summary dialog before export (D16.5)
- [ ] Exported file metadata (title, Open Graph-free, `noindex`) and a
      footer: "Generated with How I Met Your Change · model · date"

### Import (stretch)
- [ ] Drop an exported `.html` onto the home page → extract the envelope →
      validate/migrate → add to the library as read-only

### Tests
- [ ] Export of every fixture story opens in Playwright **with network
      disabled** and passes the same e2e navigation tests as the live app
- [ ] Size budget test (medium fixture < 3 MB)
- [ ] CSP test: no external requests and no `eval`

## Definition of done

- Any story in the library exports to a single HTML file that renders
  identically offline, includes saved Q&A, and warns clearly about the code
  it contains.
