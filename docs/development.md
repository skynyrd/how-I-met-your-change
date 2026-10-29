# Development

Start with [architecture](architecture.md) for the packages and how a story
is made.

## Package boundaries

`pnpm deps:check` (`scripts/check-deps.mjs`) fails when a package imports one
it may not use, or an import is missing from its `package.json`:

```
schema      ← everyone (leaf)
inventory   → schema
sources     → schema
models      → schema (errors and JSON Schema helpers only, never story types or prompts)
store       → schema
export      → schema
pipeline    → schema, inventory, models
server      → schema, sources, inventory, pipeline, models, store, export
apps/web    → schema only (talks to the engine over HTTP)
apps/cli    → the engine packages
```

Internal packages export their TypeScript source (`"exports": "./src/index.ts"`)
and run through `tsx` and Vitest; nothing is bundled yet.

## Commands

```sh
pnpm install
pnpm check          # typecheck + Biome lint/format + dependency rules + unit/integration tests
pnpm build:web      # build the reader
pnpm e2e            # Playwright + axe (fixture mode and the real engine)
pnpm dev:web        # the reader with hot reload (reference stories need no engine)
pnpm fixtures:build # regenerate packages/fixtures/data after editing a reference story
```

Working on the reader against a live engine: run
`pnpm himyc open --dev --port 5174` and `pnpm dev:web` side by side, then open
the link `himyc` prints. Vite proxies `/api` to the engine.

`pnpm e2e` needs Playwright's Chromium
(`pnpm --filter @himyc/web exec playwright install chromium`), or set
`CHROMIUM` to a browser binary you already have.

## Tests without a model

No test calls a real model.

- **`FakeRunner`** (`packages/models`) answers pipeline calls in-process.
- **The fake `claude`** (`packages/fixtures/bin/smart-fake-claude.mjs`,
  exported as `SMART_FAKE_CLAUDE`) is an executable that behaves like
  `claude -p --output-format stream-json`: it parses the labelled diff in the
  prompt, answers every stage with valid JSON, calls the MCP tools over real
  HTTP, streams thinking and partial JSON, and answers questions in plain
  text. Point the engine at it with `HIMYC_CLAUDE_BIN`; `HIMYC_FAKE_DELAY_MS`
  slows it down to watch progress, `HIMYC_FAKE_LOG` records its calls. It
  reports token counts estimated from what it was sent, so `himyc usage`
  works. `HIMYC_FAKE_MEASURE=<file>` writes one line per call with the
  sizes of its system prompt, prompt and schema (never their text), which is
  how prompt changes are measured without a model.
  `HIMYC_FAKE_SKIP_NOTES=<n>` leaves the last n blocks of each step without
  a note, and `HIMYC_FAKE_LONG=1` writes an over-long headline, to exercise
  the follow-up calls. `HIMYC_FAKE_HANG=triage` (any task word) makes that
  call report two API retries and never answer; with a short
  `HIMYC_CALL_TIMEOUT_MS` it exercises the timeout's explanation.
- **Reference stories** (`packages/fixtures/src/stories`) are hand-written
  stories built against real fixture repositories, so every ID is genuine. The
  reader's tests and screenshots use them (`/fixture/retry-idempotency`,
  `/fixture/pagination-fix`).

What the suites cover:

| Suite | Covers |
|---|---|
| `packages/*/test` | schema and validators, diff parsing and signals, git sources, the Claude Code runner (with a fake CLI), pipeline end to end, progress parsing, the server (security, jobs, questions, browser) |
| `apps/cli/test` | `himyc` end to end with the fake `claude` |
| `apps/web/test` | the walkthrough model (split rows, note order and anchoring), light and dark (contrast on every background, fonts present, Mantine's light variants) |
| `apps/web/e2e` | the outline, notes and keyboard, Diff links, mobile, the real engine (consent, progress, story, questions), axe in light and dark |

`scripts/shots.mjs <url> <dir>` takes screenshots of the main views for visual
review.

## Changing the UI

The web app is built on [Mantine](https://mantine.dev) v9 with Tabler icons
and CSS Modules; `apps/web/DESIGN.md` is the guide (surfaces instead of
lines, which component for which need, type scale, page targets). The theme
is `apps/web/src/design/mantine.tsx`; the light and dark palettes (page,
text, borders, accent, diff and syntax colors) are `design/themes.ts`, and
`apps/web/test/themes.test.ts` checks their contrast on every background.
Every screen must work in both schemes and at phone width; the axe loop in
`apps/web/e2e/a11y.spec.ts` runs in light and dark.

## Changing a prompt

Prompts are in `packages/pipeline/src/prompts.ts`. Bump `PROMPT_VERSION` on any
change. It is part of the stage cache key, so only affected stages re-run.

## Changing the story contract

`packages/schema` is the contract between the engine and the reader. A
breaking change bumps `STORY_SCHEMA_VERSION` and regenerates the fixtures
(`pnpm fixtures:build`). Stage output schemas
(`packages/schema/src/stages.ts`) must stay inside the portable JSON Schema
subset; a test checks this.
