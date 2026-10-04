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
| `packages/store` | The data directory: stories, answers, stage cache, settings |
| `packages/server` | The local engine: `Engine` (prepare → preview → generate), jobs, questions, HTTP API, security, repository browser, static reader |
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
  (progress), `/s/:id` and `/s/:id/diff` (a story), `/fixture/:name` (reference
  stories, no engine needed), `/doctor`, `/specimen`.
- Data comes through a `DataSource` (`ApiDataSource` for the engine,
  `FixtureDataSource` for reference stories); components never call `fetch`.
- `story/walkthrough.ts` turns a story into steps: diff blocks (split rows),
  notes in walkthrough order (the model's notes, or text that cites code for
  older stories), prose kept beside the code.
- Syntax highlighting (Shiki) yields token **classes**; colors come from the
  active theme's CSS variables.
- Themes (`design/themes.ts`) are data: palette, fonts, syntax colors. Their
  CSS is generated at startup, with every text color checked for contrast.

## HTTP API

All routes are on 127.0.0.1 and need the launch token
(see [security](security-and-privacy.md)).

| Route | Purpose |
|---|---|
| `GET /api/health`, `GET /api/doctor`, `GET /api/providers`, `GET /api/models` | Status (no model calls) |
| `GET /api/browse?path=`, `GET /api/repo?path=`, `GET /api/repo/log?path=&ref=` | Repository browser (read-only) |
| `POST /api/stories` | Start a story `{input, source?, models?, investigation?}` → `{jobId}` |
| `GET /api/stories`, `GET /api/stories/:id`, `DELETE /api/stories/:id` | Library; a story (202 while it's being generated) |
| `GET /api/jobs/:id`, `GET /api/jobs/:id/events` | A job and its server-sent events (replayed to late subscribers) |
| `POST /api/jobs/:id/consent`, `POST /api/jobs/:id/cancel` | Answer the egress preview; stop |
| `POST /api/stories/:id/questions`, `GET /api/stories/:id/questions` | Ask; list answers |
| `GET /api/answers/:id/events` | A streamed answer |

Job events: `source`, `consent`, `story-id`, `stage`, `progress`, `tool`,
`partial`, `warning`, `done`, `error`. Answer events: `activity`, `tool`,
`delta`, `done`, `error`. All are typed in `packages/schema/src/api.ts`.

## A job's life

```
POST /api/stories
  └─ preparing   resolve the source, build the inventory, check Claude Code
  └─ needs-consent   (only the first time for a repository) — waits for an answer
  └─ running     the pipeline; progress events stream to the browser and the terminal
  └─ done        story saved; GET /api/stories/:id now returns it
     (or failed, with {code, message, hint})
```

The CLI uses the same engine and job runner in-process; it asks for consent
in the terminal instead of the browser.
