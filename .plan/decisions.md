# Decisions & Assumptions

This file is the **single source of truth for product and architecture
decisions**. Epics reference these IDs. When a decision is made or changed,
update its status here, record it in the log, and update the affected
epics.

Status legend: 🟡 OPEN · 🟢 DECIDED · ⚪ ASSUMED (planner default; override
any time)

## Decisions

### Q1 🟢 Audience & distribution → **personal tool first; open source stays possible**
- Built for the product owner's own use. No commercial product.
- Nothing in the design blocks open-sourcing later. Our code doesn't
  restrict the license. The Claude Code runner only ever drives *each
  user's own* installed, unmodified `claude` binary with their own login.
  Anthropic's legal page explicitly does not prevent that.
- Before any public release: re-verify Anthropic's terms, pick a license,
  and add NOTICE files for fonts and grammars (Epic 15).

### Q2 🟢 Deployment shape → **local-first**
`npx himyc <url>` starts a local engine on 127.0.0.1 and opens the UI in the
browser. Keep the engine UI-agnostic so a desktop wrapper or hosted mode
stays possible, but don't build either.

### Q3 🟢 AI execution → **Anthropic only for the MVP**, behind the generic `ModelRunner`
MVP runners:
- **`claude-code-cli`**: spawns the user's installed, logged-in Claude Code
  (`claude -p`, locked down), using the **Claude plan**. Primary for the
  product owner. Opt-in caveat notice per Epic 06.
- **`anthropic-api`**: an Anthropic API key (Console billing). The clean,
  documented path. Cheap to build alongside.

Later, without touching product code: OpenAI / Gemini / OpenRouter APIs,
local models (Ollama), Codex, Copilot SDK, "Sign in with ChatGPT", and the
"run inside Claude Code" bridge (mode J). See `research/ai-execution.md`.

**Q3.1 🟢 No Anthropic API key.** The `claude-code-cli` runner is the
only live runner. `anthropic-api` is still built behind the same interface,
but it's tested against recorded fixtures only. Evals run on the Claude plan
and must be frugal (Epic 14 D14.6).

### Q4 🟢 Change sources → **PRs and commits, from GitHub (public + private) or local repos**
- GitHub: PR URLs, commit URLs and compare URLs; public and private repos
  (private via Q5 auth).
- Local: a repo path plus a commit, range or branch (`himyc .`,
  `himyc HEAD~1`, `himyc main..feature`, `himyc ~/code/app@a1b2c3`). If the
  local repo has a GitHub remote and the commits belong to a PR, offer to
  enrich with PR metadata.

### Q5 🟢 GitHub auth → **"Connect GitHub" via the OAuth device flow**
- The UI and CLI show a code and open github.com/login/device. The token is
  stored in the OS keychain.
- Sub-decision **Q5.1 ⚪ (planner default: GitHub App)**. A **GitHub App**
  with device flow gives *fine-grained, read-only* permissions (Contents,
  Pull requests, Issues, Metadata: read) and expiring, refreshable user
  tokens. But it must be **installed** on each account/org whose private
  repos you read. An **OAuth App** is simpler (no installation), but private
  access needs the `repo` scope, which includes **write** access. The
  default is a GitHub App for least privilege. Switch to an OAuth App if
  installation is a hassle.
- Fallbacks (developer convenience, also used in tests): `GITHUB_TOKEN` /
  `GH_TOKEN` env and `gh auth token`.

### Q6 🟢 Navigation → **horizontal stepper** (revised 2026-10-04 by the owner, superseding chapters + scrollytelling): one step at a time; code steps show the change as git-diff blocks (before | after) with an ordered walkthrough of numbered tooltips on the after side; ←/→ walk the notes, then the steps.

### Q7 🟢 Persistence & sharing → **local library + export as a self-contained HTML file**
- Library: past stories reopen instantly and can be regenerated with another
  model.
- Export: a single `.html` file with the story, the needed code and saved
  Q&A, readable offline in any browser with no server. New epic:
  [16-export-and-sharing](./16-export-and-sharing.md).

### Q8 🟢 Context beyond the diff → **deterministic retrieval (B) as baseline + bounded agentic investigation (C)**
- **B (always):** the engine deterministically gathers definitions/usages of
  changed symbols, related tests and callers from the repo at base/head.
- **C (on by default, toggleable):** a bounded, read-only investigation step
  in which the model explores the repository through **our own tools**
  (`read_file`, `grep`, `list_dir`, `find_symbol`) served from git objects
  at the base/head SHAs. No checkout, no shell, no network, and a
  tool-call/byte budget. Used for the story (stage S2b, Epic 07) and for
  questions (Epic 12).
- Same tools for both runners: an AI SDK tool loop for `anthropic-api`, and
  a local MCP server passed to `claude -p` for `claude-code-cli`.
- **Keep C only if the evals show it helps** (Epic 14: B vs. B+C on the
  corpus).

## Assumptions (planner defaults; override any time)

| ID | Assumption | Affects |
|---|---|---|
| A1 ⚪ | Default reader: a competent developer unfamiliar with this area of the codebase. One depth level in the MVP. | 01, 07 |
| A2 ⚪ | Desktop-first (≥ 1280 px); tablet/phone get a readable long-form fallback. | 08, 09 |
| A3 ⚪ | Stack: TypeScript, Node ≥ 22, pnpm workspaces, React 19 + Vite, Hono, Zod 4, Vercel AI SDK v7 (`@ai-sdk/anthropic`), Shiki, ELK.js, web-tree-sitter, Vitest, Playwright, Biome, CSS Modules (**no Tailwind/shadcn**). | 02, all |
| A4 ⚪ | English UI and English stories in the MVP. | 07, 15 |
| A5 ⚪ | Human context = PR body, commit messages, same-repo linked issues. No review comments or Jira/Linear in the MVP. | 04, 07 |
| A6 ⚪ | No telemetry, no accounts, single local user. | 02, 13 |
| A7 ⚪ | Size targets: excellent up to ~2k "relevant" changed lines; supported up to ~8k via map-reduce; beyond that, warn and confirm. | 05, 07 |
| A8 ⚪ | npm package `how-i-met-your-change`, CLI binary `himyc`. | 02, 15 |
| A9 ⚪ | github.com only (no GitHub Enterprise/GitLab in the MVP; interfaces stay host-agnostic). | 04 |
| A10 ⚪ | Stories are generated on demand. No background generation, no webhooks. | 02, 07 |
| A11 ⚪ | Default models (Anthropic): analysis → Opus, writing → Opus, questions → Sonnet, light/classification → Haiku. Tuned by evals. | 06, 14 |

## Decision log

| Date | ID | Decision | Notes |
|---|---|---|---|
| 2026-10-03 | — | Plan drafted; Q1–Q8 opened | Research in `research/ai-execution.md` |
| 2026-10-03 | Q1 | Personal first; open source not blocked | OSS doesn't conflict with the Claude Code runner design (user's own binary + login) |
| 2026-10-03 | Q2 | Local-first CLI + browser UI | |
| 2026-10-03 | Q3 | Anthropic only: Claude Code CLI (plan) + Anthropic API | Other runners deferred; the interface stays generic |
| 2026-10-03 | Q4 | PRs + commits; GitHub (public/private) + local repos | |
| 2026-10-03 | Q5 | OAuth device flow ("Connect GitHub"); GitHub App by default (Q5.1) | env / `gh` token fallbacks kept |
| 2026-10-03 | Q6 | Chapters + scrollytelling | |
| 2026-10-03 | Q7 | Local library + self-contained HTML export | New Epic 16 |
| 2026-10-03 | — | Implementation started: TypeScript 7, pnpm workspaces, Vitest 5, Biome 2, Zod 4 | Internal packages export TS source; run via tsx |
| 2026-10-03 | Q5.1 | GitHub App must have "Expire user authorization tokens" **off** | Refreshing expiring tokens needs the client secret, which a local tool can't protect; device flow itself needs no secret |
| 2026-10-03 | impl | RepoTools reach Claude Code through an **in-process MCP Streamable-HTTP server** (127.0.0.1, random port, secret path, one per call), not a stdio `himyc mcp-tools` subprocess | Tools run in the engine process with direct access to git objects; nothing to spawn |
| 2026-10-03 | impl | The Claude Code runner always uses `stream-json` and **fails closed** if the `system/init` event lists any tool or MCP server beyond ours; `--safe-mode` with automatic fallback to `--restricted` if safe mode drops our MCP server | Runtime proof of isolation on every call |
| 2026-10-03 | impl | Pipeline v1 implements only the **compact** execution plan (≈ 6 + N calls) | Only live runner is the CLI (process overhead per call); granular plan later if evals show a benefit |
| 2026-10-03 | impl | `models → schema` allowed (errors + JSON Schema helpers only); `qa → inventory` allowed; test files exempt from dependency rules (must still declare deps) | Shared error type; integration tests wire real packages |
| 2026-10-03 | Q3.1 | No API key → Claude Code CLI runner is the only live runner | API runner kept, fixture-tested |
| 2026-10-03 | Q8 | Deterministic retrieval + bounded read-only agentic investigation | Validated by evals; toggleable |
| 2026-10-03 | impl | Web: Vite + React 19 + CSS Modules, no component library; Shiki (custom themes) and ELK.js with our own SVG renderer | Keeps the editorial look of Epic 08 and avoids default UI kits |
| 2026-10-03 | impl | The sticky stage is driven by a precomputed **frame plan** per chapter (`story/frames.ts`); each layout maps blocks to frames | Testable without a browser; stage changes only when the frame changes |
| 2026-10-03 | impl | `--ink-3` raised to ≥ 4.5:1 on paper and diff rows (day `#68635a`, night `#9a9488`); the diff highlight replaces the add/del wash instead of stacking on it | axe found tertiary text at 2.7:1; contrast is now enforced by the e2e suite |
| 2026-10-03 | impl | Playwright e2e in `apps/web/e2e` (desktop + mobile projects, axe in both themes) runs as a separate Ubuntu CI job | Fixture mode needs no server or model |
| 2026-10-03 | impl | Engine server = Hono on `@hono/node-server`, 127.0.0.1 + random port; `himyc <input>` serves the reader and opens the browser in interactive terminals, prints and exits otherwise | Scripts and evals keep the plain CLI; people get the reader |
| 2026-10-03 | impl | Generation runs as an in-memory **job**; consent is a pause in the job (`needs-consent` + `EgressPreview` event, answered via `POST /api/jobs/:id/consent`) and is remembered per repository + runner | The same flow serves the terminal and the browser; nothing is sent before an answer |
| 2026-10-03 | impl | SSE is read with `fetch` streaming so the token travels in an `Authorization` header; the UI keeps the token in `sessionStorage` for the tab and strips it from the URL | No tokens in URLs or cookies; reload keeps working (Epic 13 asked us to pick one) |
| 2026-10-03 | impl | Story ids come from `storyIdFor(source, shas, profile)` (exported by the pipeline), so the reader can open `/s/:id` before the analysis finishes | |
| 2026-10-03 | impl | The smart fake `claude` lives in `packages/fixtures/bin` (`SMART_FAKE_CLAUDE`) and drives CLI, server and browser end-to-end tests | One test double for the whole engine |
| 2026-10-04 | Q6 | **Stepper + diff blocks replace scrollytelling** (owner: "didn't like the blog format at all") | Steps = chapters; concept steps show their hunks split before/after; notes = `presentation.annotations` (the model's walkthrough, prompt v2) or, for older stories, prose that cites code; the scrolling page, sticky stage and frame planner were removed |
| 2026-10-04 | impl | Present prompt v2: annotations are the step's walkthrough — 2–6 ordered notes on new-side changed lines, ≤ 160 chars | They become the numbered tooltips; prompt bump re-runs only the present stage |
| 2026-10-04 | impl | Claude Code runner reports activity (launching/started/thinking/writing/using-tool/queued/silent) and partial structured output; a 45 s silence watchdog; one diagnostics log per call (no prompts or answers) | A local commit "stuck on sorting" gave no signal; now the UI and `himyc doctor` show whether Claude Code started, is thinking, or is silent |
| 2026-10-04 | impl | Effort per role (`--effort low…max`) in profiles, story ids and the stage cache; UI groups "analysis and writing" vs "sorting" | Owner asked for e.g. Opus 5.5 at xhigh for the analysis |
| 2026-10-04 | impl | Repository browser (directory names, branches, log) is read-only and token-protected; revisions that look like git options are refused everywhere | Browser-started stories send a structured `SourceRef`, not a parsed string |
| 2026-10-04 | impl | Questions (Epic 12): per step or per walkthrough note, answered by the user's Claude Code with its own model/effort choice (default sonnet), streamed as plain Markdown (safe subset renderer), threads per step kept in `questions.json` next to the story | The repository is re-opened read-only so answers can use RepoTools (8 calls max); questions need the repository's earlier consent |
| 2026-10-04 | impl | **Themes** (owner): 15 themes — Paper and Ink plus 13 based on open-source editor themes (Solarized ×2, Dracula, Nord, Gruvbox, Monokai, One Dark, GitHub Light, Tokyo Night, Catppuccin ×2, Rosé Pine, Ayu Light), each with its own trio of open fonts (Fontsource, OFL/Apache) | `design/themes.ts` is the single source; CSS is generated at startup |
| 2026-10-04 | impl | Every theme is held to WCAG AA: `ensureContrast` moves a text or syntax color toward black/white (same hue) until it reaches 4.5:1 on paper, paper-2, the diff tints and the active-note wash; a unit test checks all themes and axe runs on each in e2e | Original editor palettes often miss AA (comments, Solarized/Catppuccin Latte/Ayu accents), so those come out deeper/lighter than the originals |
| 2026-10-04 | impl | Syntax highlighting is theme-neutral: one Shiki theme with sentinel colors yields token classes, colored with `var(--syn-*)` | Switching themes never re-highlights |
| 2026-10-04 | impl | Triage in batches of ≤ 40 units (parallel); tier derived from category; missing units asked again; an unusable batch is split down to single units; what still fails goes to Other changes with `TRIAGE_INCOMPLETE` (prompt v3) | A 255-unit commit failed the whole story after one bad Haiku answer; one batch must never fail the story |
| 2026-10-04 | impl | `himyc` rebuilds `apps/web/dist` when the reader's sources are newer than the build (dev checkouts only; `HIMYC_WEB_ROOT` skips it) | After a pull, `himyc open` kept serving the old reader |
| 2026-10-04 | impl | Reader caps relaxed and counted in visible characters (note 240, thesis/bridge 240, headline 140, prose 1200); prompts ask for clearly less (PROMPT_BUDGETS 180/160/160/110) | Owner saw ~20 "annotation too long" lines: the prompt asked ≤ 160 chars against a 90 cap. Relaxing a limit keeps every valid story valid, so no STORY_SCHEMA_VERSION bump |
| 2026-10-04 | impl | Lengths, walkthrough coverage/order, stray note lines and emphasis counts are **advisory** checks (`advise` on generateObject): one repair round, then accepted; over-cap text is fitted at assembly (sentence, else word + "…", code spans and markup kept balanced) | A long note or a gap is worth one fix attempt, never a failed step |
| 2026-10-04 | impl | "partial" means a part could not be written (opening, a step, the synthesis); everything else is a warning, one line per kind, in words, without internal paths | Warnings are for the reader, not a debug dump |
| 2026-10-04 | impl | Present prompt v4: `<step_hunks>` lists the step's hunks (only those whose lines the prompt prints) in reading order; at least one note per hunk, top to bottom, deletion-only hunks on a "-" line | Owner: most diff blocks had no note |
| 2026-10-04 | impl | Served model: the runner reads it from Claude Code's init event; StageRecord.servedModel/effort, progress events and answers carry it; aliases are labelled with the version they last resolved to (`<data dir>/models.json`, LATEST_MODELS fallback); every human-facing name goes through `modelLabel()` | Owner wants "Opus 5.5" everywhere, not "opus" |
| 2026-10-04 | impl | Story page from 1100×560 px: a fixed-height column (header, stepper, two independently scrolling panes, pager) with a keyboard-accessible divider (fraction in localStorage); smaller screens keep one scrolling column | Owner had to scroll through the whole diff to read the explanation |
| 2026-10-04 | impl | Every changed block gets a note: a block nothing explains gets its unit's triage summary (source "summary", hollow marker, "Summary of this change"); notes are numbered in display order (block, row, before side then after side) | Notes walk down the page and no block is left unexplained |
| 2026-10-04 | impl | Diff blocks strip shared indentation ("indent −N"), wrap with a hanging indent at token boundaries, show the open note as an inline row (never an overlay), keep the add/del tint on the active line; Split/Unified toggle (unified by default under 800 px of pane) | Owner: blocks were cramped and the tooltip hid code |
| 2026-10-04 | impl | Diff blocks are React.memo and only the active block re-renders on note moves; above 1,200 code lines the divider drags as a guide and applies on release | Note moves on an 80-block step must stay under a frame |
| 2026-10-04 | impl | Highlighting accepts any Shiki-bundled language id from the inventory (dart, proto, scala…) | The owner's change was Kotlin, Dart and proto |
| 2026-10-04 | impl | **Owner override of 08 for the library**: flat story cards (paper-2, 1px rule, 4px radius, no shadows) with badges (repository, change, status, models with versions, counts); one stretched headline link per card | Owner asked for cards with repository badges |
| 2026-10-04 | impl | Library index `stories/index.json` (one card per story, valid while story.json's mtime+size are unchanged, versioned by LIBRARY_CARD_VERSION); `libraryItem()` in @himyc/schema serves engine and fixtures; GET /api/stories lists running stories first; DELETE is token-protected and 409 while a story is being told | Listing stays fast with many stories; one card shape everywhere |
| 2026-10-04 | impl | Export (D16.1–D16.3): the offline page is a second Vite build (`dist/export/reader.html`, inline script hashed in a strict CSP, Shiki/ELK stubbed); the exporting browser precomputes highlighting and ELK layouts and embeds the current theme's fonts; envelope + template slots in @himyc/schema (`export.ts`) | One file a teammate can open offline, same renderer as the live reader |
| 2026-10-04 | impl | Markdown export lives in packages/export (served by GET /api/stories/:id/export?format=md\|json\|html) and is sized for PR descriptions (hunks capped, Mermaid diagrams, footnoted claims); `himyc export` writes md/json/html (html from the CLI without precomputed highlighting) | Reusable by CLI and engine; the web may import only @himyc/schema |
