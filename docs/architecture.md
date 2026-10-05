# Architecture

A pnpm monorepo in TypeScript. Internal packages export their TypeScript
source and run through `tsx` and Vitest.

## Packages

| Package | Responsibility |
|---|---|
| `packages/schema` | **The contract**: IDs, inventory, `ChangeStory`, stage outputs, API DTOs, rich text, reference resolution, validators |
| `packages/sources` | Reading changes: input parsing, local git, GitHub (API + cached clone), tokens |
| `packages/inventory` | Unified diff → inventory: files, hunks, lines, units, signals; packing units into prompts |
| `packages/models` | The model runtime: runner interface, Claude Code runner, router (roles → models, effort, concurrency), schema validation + repair, MCP tool server |
| `packages/pipeline` | Inventory → story: stages, prompts, checks, progress, questions, RepoTools |
| `packages/store` | The data directory: stories (in a folder Settings can move), answers, stage cache, settings |
| `packages/qa` | Reserved for contextual question answering (Epic 12); empty today — questions are answered by `answerQuestion()` in `packages/pipeline` |
| `packages/export` | Writing a story to a file: Markdown for a pull request description, the `{story, bundle}` JSON, the offline page (an envelope placed into the prebuilt offline reader, with the house fonts inlined) |
| `packages/server` | The local engine: `Engine` (prepare → preview → generate), jobs, questions, HTTP API, security, repository browser, static reader, export route |
| `packages/fixtures` | Hand-written reference stories, fixture repositories, the fake `claude` used in tests |
| `apps/cli` | `himyc` |
| `apps/web` | The reader (Vite + React) |

Dependency rules are enforced by `pnpm deps:check`: `schema` is a leaf
everyone may use; the reader (`apps/web`) depends on `schema` only and talks
to the engine over HTTP; `models` knows nothing about stories.

## The story contract

`ChangeStory` (in `packages/schema/src/story.ts`) holds the meta data, the
problem, the solution, the concepts (with their references, notes, claims and
presentation), the teaching order, the synthesis, the other-change groups, the
classification of every unit, context files, coverage, provenance (which model
ran which stage, timings, usage) and warnings. Its companion `DiffBundle`
carries the inventory and the windows of extra files the model read.
`validateStory()` enforces the invariants: total coverage, resolvable
references, verbatim quotes, a valid teaching order, diagram limits, tokens
that point to existing things.

## The reader

- Routes: `/` (library + new story), `/new` (repository browser), `/run/:job`
  (progress), `/s/:id` and `/s/:id/diff` (a story and its Diff page),
  `/fixture/:name` and `/fixture/:name/diff` (reference stories, no engine
  needed), `/doctor`, `/specimen`. The reader's place is the address hash
  (`#c-C1/7`).
- Data comes through a `DataSource` (`ApiDataSource` for the engine,
  `FixtureDataSource` for reference stories); components never call `fetch`.
- `story/walkthrough.ts` turns a story into steps: diff blocks (split rows),
  notes in walkthrough order (the model's notes, or text that cites code for
  older stories), prose kept beside the code.
- `story/reader/layout.ts` decides per file whether a block reads split or
  unified, from the code pane measured in columns of the code font, and
  simulates wrapping to size the placeholders of blocks far from view (they
  are drawn as they come near).
- Syntax highlighting (Shiki) runs in a module worker
  (`code/highlight.worker.ts`; the main thread only without a Worker) and
  yields token **classes**; colors come from the active theme's CSS
  variables. Results reach the views a few per animation frame, the step just
  opened first.
- The offline page is a separate build (`vite.export.config.ts`,
  `export/reader.tsx`): the same reader with the story embedded, highlighting
  and diagram layouts precomputed, and no network access.
- Components are Mantine's (`design/mantine.tsx`, driven by the app's theme
  store so light, dark and System stay in one place). The two palettes
  (`design/themes.ts`) are data: page, text, accent, diff and syntax colors;
  their CSS is generated at startup, with every text color checked for
  contrast.

## HTTP API

All routes are on 127.0.0.1 and need the launch token
(see [security](security-and-privacy.md)).

| Route | Purpose |
|---|---|
| `GET /api/health`, `GET /api/doctor`, `GET /api/providers`, `GET /api/models` | Status (no model calls) |
| `GET /api/browse?path=`, `GET /api/repo?path=`, `GET /api/repo/rev?path=&rev=`, `GET /api/repo/log?path=&ref=` | Repository browser (read-only); `rev` resolves a revision or range as you type |
| `POST /api/stories` | Start a story `{input, source?, models?, investigation?}` → `{jobId}`; a local input that names no folder, repository or commit is answered with 400 at once |
| `GET /api/settings`, `PUT /api/settings` | Models, explain-tests, the stories folder and the export file name pattern. `PUT {models?, explainTests?, storiesDir?, moveStories?, exportName?}` changes only what is sent (`storiesDir: null`, `exportName: null`: the defaults); a bad folder or pattern is a 400 with the reason, and a change of folder answers with `moved: {moved, left}` |
| `GET /api/stories`, `GET /api/stories/:id`, `DELETE /api/stories/:id` | Library (`LibraryItem[]`, runs included); a story (202 while it's being generated) |
| `GET /api/stories/:id/export?format=md\|json\|html&qa=0` | The story as a file (Markdown, `{story, bundle}`, or an offline page) |
| `GET /api/jobs`, `GET /api/jobs/:id`, `GET /api/jobs/:id/events` | Runs; a job and its server-sent events (replayed to late subscribers) |
| `POST /api/jobs/:id/consent`, `POST /api/jobs/:id/cancel` | Answer the egress preview; stop |
| `POST /api/jobs/:id/retry` `{allowLarge?}`, `DELETE /api/jobs/:id` | Try again (a new job from the stored request; 409 for runs started in a terminal); dismiss a failed run |
| `POST /api/stories/:id/questions`, `GET /api/stories/:id/questions` | Ask; list answers |
| `GET /api/answers/:id/events` | A streamed answer |

Job events: `source`, `consent`, `story-id`, `stage`, `progress`, `tool`,
`partial`, `warning`, `done`, `error`. Answer events: `activity`, `tool`,
`delta`, `done`, `error`. All are typed in `packages/schema/src/api.ts`.

## A job's life

```
POST /api/stories
  └─ checked     a local input is checked first (folder, repository, revision) → 400 in words
  └─ preparing   resolve the source, build the inventory, check Claude Code
  └─ needs-consent   (only the first time for a repository) — waits for an answer
       └─ declined → cancelled {declined: true}   ("Not sent")
  └─ running     the pipeline; progress events stream to the browser and the terminal
       └─ above 8,000 story-relevant lines → failed CHANGE_TOO_LARGE {lines, units, limit},
          before any model call; POST /api/jobs/:id/retry {allowLarge: true} tells it anyway
  └─ done        story saved; GET /api/stories/:id now returns it
     (or failed, with {code, message, hint}; or cancelled: "Stopped by you")
```

A retry is a new job from the stored browser request; finished stages come
from the cache, so it never re-sends finished work. A newer run of the same
story replaces an older failed or waiting one in the library.

The CLI uses the same engine and job runner in-process; it asks for consent
in the terminal instead of the browser.
