# Epic 02 — Architecture & Foundation

> Status: DECIDED. Q2 → **local-first** (CLI + local engine + browser UI).
> Q3 → Anthropic-only runners. Q7 → library + HTML export (Epic 16).

## Purpose

Define the system's shape, package boundaries, contracts between layers, and
the engineering foundation (repo, tooling, CI). Other epics can then be built
in parallel by different agents without stepping on each other.

## Scope

In scope:
- Runtime topology and process model
- Monorepo layout, package responsibilities, dependency rules
- Local HTTP API between the UI and the engine
- Storage layout (cache, settings, secrets)
- Error model, logging, configuration
- Scaffolding: workspace, TypeScript config, lint/format, test runners, CI
- Agent conventions (`AGENTS.md` / `CLAUDE.md`) for the coding agents that
  will implement epics

Out of scope: the internals of each package (owned by their epics).

## Topology (decided, Q2): local-first

```
┌──────────────────────────── user's machine ────────────────────────────┐
│                                                                        │
│  $ himyc https://github.com/org/repo/pull/482                          │
│        │                                                               │
│        ▼                                                               │
│  ┌─────────────┐  starts   ┌──────────────────────────────────────────┐ │
│  │ apps/cli    │──────────▶│ engine server (127.0.0.1:random port)    │ │
│  └─────────────┘  & opens  │  ├─ sources    (git, GitHub API)         │ │
│        │          browser  │  ├─ inventory  (diff parse, heuristics)  │ │
│        ▼                   │  ├─ pipeline   (staged analysis)         │ │
│  ┌─────────────┐  HTTP+SSE │  ├─ models     (ModelRunner providers)   │ │
│  │ apps/web    │◀─────────▶│  ├─ store      (cache, settings)         │ │
│  │ (browser UI)│  + token  │  └─ secrets    (keychain/env)            │ │
│  └─────────────┘           └───────┬────────────────┬─────────────────┘ │
│                                    │                │                  │
│                     local CLIs     │                │  git clone/fetch │
│                  (claude, codex,   │                │                  │
│                   ollama…)  ◀──────┘                ▼                  │
└────────────────────────────────────┼────────────────┼──────────────────┘
                                     ▼                ▼
                         model provider APIs     github.com
                         (only the one the
                          user selected)
```

Why local-first is recommended:
- It is the **only** topology that can drive a locally installed,
  user-authenticated CLI (Claude Code, Codex CLI, Gemini CLI) or a local
  model (Ollama). A hosted server cannot use a person's Claude subscription.
  See `research/ai-execution.md`.
- Private source code goes only to the model provider the user picked. It
  never reaches a server we operate.
- Local repositories and local branches come almost for free (same git code
  path).
- No accounts, no backend ops, no database hosting for the MVP.

Alternatives considered (not built, kept possible):
- **Desktop app (Tauri/Electron):** the same engine, packaged. It can be added
  later, because the engine runs as a separate process from the UI.
- **Hosted web app:** API-key-only providers, GitHub OAuth, and server-side
  handling of private code. That needs a different security posture.
  The architecture keeps it *possible*: the engine packages don't depend on
  the CLI or on local-only APIs except through the `ModelRunner` and
  `ChangeSource` interfaces.

## Monorepo layout (proposed)

```
/
├─ apps/
│  ├─ cli/          # `himyc` entry: arg parsing, starts server, opens browser
│  └─ web/          # UI (story, diff, questions, settings)
├─ packages/
│  ├─ schema/       # Zod schemas + TS types: ChangeStory, stage IRs, API DTOs   (Epic 03)
│  ├─ sources/      # ChangeSource: GitHub (git + API), local git               (Epic 04)
│  ├─ inventory/    # diff parser, mechanical-change heuristics, context packer (Epic 05)
│  ├─ models/       # ModelRunner interface + providers + router                (Epic 06)
│  ├─ pipeline/     # staged analysis, prompts, validation/repair               (Epic 07)
│  ├─ qa/           # contextual question answering                             (Epic 12)
│  ├─ export/       # library index + self-contained HTML export               (Epic 16)
│  ├─ server/       # local HTTP API, SSE progress, auth token, store           (Epic 02)
│  ├─ store/        # cache + settings + secrets abstraction                    (Epic 02/13)
│  └─ fixtures/     # golden corpus, hand-written stories, recorded model I/O  (Epic 03/14)
├─ .plan/           # this plan
├─ AGENTS.md        # conventions for coding agents (CLAUDE.md symlink/import)
└─ package.json / pnpm-workspace.yaml / tsconfig.base.json / biome.json
```

### Dependency rules (enforced by lint / dependency-cruiser)

```
schema      ← everyone (leaf; depends on nothing internal)
sources     → schema
inventory   → schema
models      → (nothing internal; generic over JSON Schema/Zod) — must NOT import pipeline/schema story types
pipeline    → schema, inventory, models
qa          → schema, models
server      → schema, sources, inventory, pipeline, qa, models, store
web         → schema (types + DTOs) only; talks to server over HTTP. Never imports engine packages.
export      → schema (+ the built web reader bundle as an asset)
cli         → server, export, models (for `himyc mcp-tools`)
```

Key rules:
- **The UI renders from a `ChangeStory` JSON plus a diff bundle only.** It
  never calls models or git. That makes fixture-driven UI development possible
  now, and static export possible later.
- **Product logic never knows the provider.** The pipeline asks the model
  router for a runner by *role* (`analysis`, `writing`, `questions`,
  `classification`), never by vendor.
- **Providers never know the product.** `models` exposes generic primitives
  (structured generation, text generation, streaming). They contain no
  story-specific prompts.

## Tech stack (proposed — assumption A3; override if you have preferences)

| Concern | Choice | Why |
|---|---|---|
| Language | TypeScript (strict) everywhere | One type system shared by schema, engine and UI. |
| Runtime | Node.js ≥ 22 LTS | Runs `git` and local CLIs as subprocesses; the target devs already have it. |
| Package manager | pnpm workspaces | Fast, strict, standard for TS monorepos. |
| Schemas | Zod 4 → JSON Schema | One source of truth for runtime validation and model structured output. |
| Server | Hono (on Node) | Small, typed, SSE support, also portable to a hosted/edge runtime later. |
| UI | React 19 + Vite, React Router | Mature ecosystem for complex interactive views. Nothing in the visual identity depends on it. |
| Styling | CSS Modules + CSS custom-property design tokens | Deliberately **not** Tailwind or shadcn defaults (see Epic 08). |
| Motion | Motion (`motion/react`) + View Transitions API where supported | Shared-element and layout transitions. |
| Code highlighting | Shiki (in a Web Worker) | Accurate TextMate grammars and theming. |
| Diagram layout | ELK.js (layered) + our own SVG renderer | Full control over the look, unlike the Mermaid defaults. |
| Code structure | web-tree-sitter (WASM grammars) | Symbol extraction for change units (Epic 05). |
| Tests | Vitest, Playwright (+ axe), recorded model fixtures | See Epic 14. |
| Lint/format | Biome | One fast tool. |

## Local HTTP API (engine ↔ UI)

All routes are under `/api`. Each request needs a per-launch bearer token,
which the CLI passes to the browser in the URL fragment and the UI keeps in
memory (Epic 13). The server binds only to `127.0.0.1` and validates
`Host`/`Origin`.

```
POST   /api/stories                    {input: string, profileId?: string}  → {storyId, status}
GET    /api/stories                    → library listing (Epic 16)
DELETE /api/stories/:id                → remove from library
POST   /api/stories/:id/export         {includeFullFiles, includeOtherDiffs, includeQA} → .html (Epic 16)
POST   /api/github/device/start        → {userCode, verificationUri, interval}  (Epic 04 device flow)
GET    /api/github/device/poll         → pending | connected | error
DELETE /api/github/connection          → disconnect
GET    /api/stories/:id                → ChangeStory (partial while running)
GET    /api/stories/:id/events         → SSE: stage progress, partial results, warnings, errors
GET    /api/stories/:id/diff           → DiffBundle (files, hunks, lines, full-file contents on demand)
GET    /api/stories/:id/files/:fileId?side=old|new → full file text (for "expand context")
POST   /api/stories/:id/preflight      → EgressPreview (what would be sent where) — before running models
POST   /api/stories/:id/questions      {conceptId?, question, threadId?} → {threadId, answerId}
GET    /api/stories/:id/questions/:answerId/events → SSE: streamed answer
GET    /api/providers                  → available runners + detected status (installed, logged-in, key present)
GET/PUT /api/settings                  → profiles, per-role model routing, privacy prefs
POST   /api/stories/:id/rerun          {fromStage, profileId?} → re-run later stages with another model
```

## Storage layout

```
$XDG_DATA_HOME/how-i-met-your-change/  (macOS: ~/Library/Application Support/…, Windows: %APPDATA%)
├─ repos/<host>/<owner>/<repo>.git     # blobless partial clones (Epic 04)
├─ stories/<storyId>/                  # the default stories folder; `settings.json` `storiesDir` chooses another
│   ├─ source.json                     # resolved source descriptor + metadata
│   ├─ inventory.json                  # deterministic (Epic 05)
│   ├─ stages/<stage>.<hash>.json      # per-stage outputs, keyed by input+prompt+model hash
│   ├─ story.json                      # assembled ChangeStory
│   └─ qa/<threadId>.json
├─ settings.json                       # non-secret settings (models, storiesDir, exportName, consents…)
└─ logs/                               # off by default; redacted (Epic 13)
Secrets → OS keychain (via @napi-rs/keyring) or env vars; never in settings.json.
```

The cache key for a story is
`(source identity, headSha, baseSha, pipelineVersion, model profile)`.
Stage outputs are cached individually, so changing only the *writing* model
reuses the analysis stages.

## Error model

- Typed errors with a stable `code`, such as `SOURCE_NOT_FOUND`,
  `SOURCE_AUTH_REQUIRED`, `GITHUB_RATE_LIMITED`, `CHANGE_TOO_LARGE`,
  `PROVIDER_NOT_CONFIGURED`, `PROVIDER_AUTH_FAILED`, `PROVIDER_RATE_LIMITED`,
  `MODEL_OUTPUT_INVALID`, `MODEL_CONTEXT_EXCEEDED`, `CANCELLED`.
- Every error carries user-facing copy plus a remediation hint, and is
  rendered by Epic 15.
- Partial success is first-class: a story can be `complete`, `partial` (some
  stages failed and the UI degrades) or `failed`.

## Important design decisions

- **D2.1** Local-first engine plus browser UI (decided, Q2).
- **D2.2** The UI is a pure renderer of `ChangeStory` + `DiffBundle`. This
  enables fixture-driven development, static export and a future hosted mode.
- **D2.3** The ModelRunner, ChangeSource and Store interfaces are the only
  seams to the environment. Everything else is pure TypeScript and testable
  without network access.
- **D2.4** Per-stage caching, keyed by content hashes. Re-running with another
  model only redoes the affected stages.
- **D2.5** Engine progress is streamed over SSE. The UI can show the problem
  and solution chapters while later stages are still running.
- **D2.6** No telemetry in the MVP.

## Dependencies

- Upstream: Epic 01 (scope). Decision Q2 (topology) and assumption A3 (stack).
- Downstream: every implementation epic uses the scaffolding, package
  boundaries and API defined here.

## Risks / open questions

- **Q2 (topology)** changes auth, security and distribution. Settle it first.
- Distribution: `npx himyc` needs Node ≥ 22 and `git` on PATH. Acceptable for
  developers. A desktop app would remove the Node requirement.
- Native module (keyring) install friction on some platforms. Fallback: env
  vars plus an encrypted file with a warning.
- Local server security (DNS rebinding, CSRF from other sites). Covered in
  Epic 13, but this epic must implement the hooks.
- Windows path and process quirks (spawning CLIs, long paths). Add Windows to
  the CI matrix early.

## TODO

### Decisions
- [x] Resolve Q2 (topology). A3 (stack) stays an assumption unless the
      owner objects
- [ ] Record ADRs (short "context / decision / consequences" notes) in
      `docs/adr/` for D2.1–D2.6.

### Repository scaffolding
- [x] Initialize the pnpm workspace (`pnpm-workspace.yaml`, root
      `package.json` with `engines.node >= 22`)
- [x] `tsconfig.base.json` (strict, `moduleResolution: bundler`/`nodenext`
      per package type), project references per package
- [x] Create the empty packages listed in the layout, each with
      `package.json`, `src/index.ts`, `tsconfig.json` and a README
      stating ownership (epic number)
- [x] Biome config (lint + format). Add an `.editorconfig`
- [x] Vitest workspace config. Add one passing test per package
- [x] Enforce the dependency rules (dependency-cruiser or Biome
      `noRestrictedImports`). CI fails on violations
- [ ] Root scripts: `dev`, `build`, `typecheck`, `lint`, `test`,
      `test:e2e`, `eval` (placeholder)
- [ ] GitHub Actions CI: install → typecheck → lint → unit tests on
      ubuntu/macos/windows. Playwright job on ubuntu
- [x] `AGENTS.md` at the root (with `CLAUDE.md` importing it):
  - [x] How to pick an epic, how to update checkboxes in `.plan/`
  - [x] Package boundaries and dependency rules
  - [x] "Never change `packages/schema` without bumping `schemaVersion` and
        updating fixtures"
  - [x] Commands to run before committing
- [x] `.gitignore` and a minimal `README.md`. No LICENSE yet (personal
      tool, Q1; decided before any public release)

### CLI (`apps/cli`)
- [x] `himyc <input>` where input is a GitHub PR, commit or compare URL,
      or a local path/ref/range (Epic 04 formats)
- [ ] Subcommands: `himyc login` / `logout` (GitHub device flow),
      `himyc export <storyId> -o file.html`, `himyc ls` (library),
      `himyc mcp-tools` (internal: RepoTools MCP server for the Claude
      Code runner, Epic 06), `himyc doctor`, `himyc cache`
- [ ] Flags: `--profile`, `--port`, `--no-open`, `--json` (print the story
      JSON and exit, which is also useful for evals), `--rerun-from <stage>`,
      `--verbose`
      _`--port`, `--no-open`, `--json`, `--out`, `--model`, `--yes` done; `--profile`, `--rerun-from`, `--verbose` remain_
- [x] Start the engine server on `127.0.0.1` with a random free port, generate
      a per-launch token, and open `http://127.0.0.1:<port>/#token=…`
      _`himyc <input>` (interactive terminals) and `himyc open`; `HIMYC_SERVER_TOKEN` fixes the token for browser tests_
- [x] Clean shutdown: kill child processes (model CLIs) on SIGINT
      _Ctrl-C cancels the job (the runner kills `claude`) and closes the server; a second Ctrl-C exits at once_
- [x] `himyc doctor`: checks node, git, GitHub connection (and app
      installation coverage), Claude Code install + `auth status`, and
      Anthropic API key presence (uses Epic 06 detection)

### Engine server (`packages/server`)
- [ ] Hono app with the routes above. Request/response DTOs come from
      `packages/schema`
      _stories (list/get/delete/create), jobs (get/events/consent/cancel), providers, health. Device flow, export, preflight, questions, settings and rerun are still to do_
- [x] Token auth middleware, plus Host/Origin validation (Epic 13 spec)
- [x] Job runner: one analysis job per story, cancellable, with progress
      events. Jobs are in-memory, and results are persisted via the store
      _`JobRunner`: in-memory jobs, consent pause, replayable events_
- [x] SSE endpoint with event types: `stage:start`, `stage:progress`,
      `stage:done`, `story:partial`, `warning`, `error`, `done`
      _Event types follow `JobEvent` (`source`, `consent`, `story-id`, `stage`, `tool`, `partial`, `warning`, `done`, `error`)_
- [x] Serve the built `apps/web` assets in production mode. Dev mode proxies
      to Vite
      _Dev mode is the other way round: Vite proxies `/api` to `himyc open --dev --port 5174`_
- [ ] Error mapping (typed errors → HTTP status + `{code, message, hint}`)
      _engine errors reach the UI as `{code, message, hint}` over SSE; HTTP statuses cover validation/404/409 only_

### Store (`packages/store`)
- [x] Resolve the platform data dir (XDG / macOS / Windows)
- [x] Story cache read/write with atomic writes (write-temp + rename)
- [x] Stage cache keyed by a content hash (`hash(stageName, stageVersion,
      inputHash, modelId, promptHash)`)
- [ ] Settings file with schema validation and migration on version bump
- [ ] Secrets interface (`get/set/delete`). Keychain implementation plus an
      env-var implementation. The secrets backend itself is in Epic 13
- [ ] `himyc cache ls|clear` commands

### Web app shell (`apps/web`) — structure only; visuals are in Epics 08–12
- [x] Vite + React app with routing: `/` (input/library),
      `/s/:storyId` (story), `/s/:storyId/diff` (diff),
      `/settings`
      _`/`, `/s/:id`, `/s/:id/diff`, `/run/:jobId`, `/fixture/:id`, `/specimen`; `/settings` not yet_
- [x] API client generated or typed from `packages/schema` DTOs. SSE hook
      _`ApiDataSource` typed from `@himyc/schema` DTOs; SSE via fetch streaming_
- [x] **`DataSource` abstraction** (`ApiDataSource`, `FixtureDataSource`,
      and later `StaticDataSource` for exports, Epic 16). Components never
      call `fetch` directly
- [x] **Fixture mode**: `?fixture=<name>` loads a story and diff bundle from
      `packages/fixtures` with no server. This is required by Epics 09–11
      so they can start before the pipeline exists
      _`/fixture/:id` instead of `?fixture=`_
- [ ] Global state: current story, current chapter or concept, story/diff
      mode, question threads (a small store such as Zustand or React context.
      No heavy framework)

### Observability (local only)
- [ ] Structured logger with levels and a redaction hook (Epic 13). Writes
      to a file only when `--verbose` or debug is on
- [x] Per-stage timing, token-usage and estimated-cost records attached to
      the story metadata (shown in a "how this was made" panel, Epic 15)

## Definition of done

- `pnpm i && pnpm dev` starts the server and UI. `himyc --help` works.
- CI is green on all three OSes. Dependency rules are enforced.
- Fixture mode renders a placeholder story from `packages/fixtures`.
- `AGENTS.md` lets a fresh agent pick up any epic without reading chat history.
