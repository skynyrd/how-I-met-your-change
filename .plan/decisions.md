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
| 2026-10-04 | impl | Reader place: the address holds `#<step>/<n>` (replaceState, history.state kept) and the tab's sessionStorage `himyc-place:<basePath>`; only moves write the address; a hash naming another note of the same step opens it in view; crossing between one column and two panes re-reveals the open note; after the reader scrolls, → / ← open a note in view, or go on from the walkthrough's place above or below all notes | Reload, Diff page, Back and shared links return to the same note; reading never restarts the walkthrough |
| 2026-10-04 | impl | Auto layout per file (`himyc-diff-view` gains `auto`, the default, stored as absent): the code pane is measured in columns of the code font (probe + ResizeObserver, quantized to 4); a file is split when ≥ 90% of its changed lines fit one row per side and none needs more than two, else unified ("unified · long lines"); new/deleted files are one column; an explicit Split gives way below 30 columns a side | The owner's Kotlin was unreadable side by side at laptop widths, short files read better split |
| 2026-10-04 | impl | Big steps: blocks far from view are placeholders sized by simulated wrapping until within 1.5 pane heights (one IntersectionObserver, 6-block startTransition chunks); drawn blocks use `content-visibility: auto` with an estimated size, and a block laid out for a note stays laid out; reveal() jumps to far targets and glides only to near ones; perf budgets are tested on the built reader, best of three scaled by a CPU probe | A 255-change commit must open and walk without long tasks; dev-build React makes e2e timings noise |
| 2026-10-04 | impl | Wrapped code (story blocks and Diff page share `code/WrapText.tsx`): indentation is drawn by padding/text-indent while its spaces stay in a hidden absolutely placed span (copying keeps them); lines longer than min(60, the block's columns) offer `<wbr>` at member accesses, brackets and commas; ≤ 700 px indentation is drawn at half width and line numbers are slimmer; `layout.ts` wrapRows mirrors this (first row beside the indent, no break at its end) | Review: 96–200 lines started with an empty row and 240 Kotlin lines broke inside a name on phones |
| 2026-10-04 | impl | Notes: "Ask about this note" opens a compact AskBox under the note, its answers stay there and are counted in the notes list; the notes list scrolls on its own without overscroll containment (the wheel goes on to the explanation at its end); marker column 2rem (2.7rem from 100 notes), a square focus ring distinct from the round pressed ring | Questions stay with what they ask about; no scroll trap on long lists; focus and pressed never look alike |
| 2026-10-04 | impl | Shiki runs in a module worker (`code/highlight.worker.ts`; main thread only without a Worker), results reach views about 8 per frame, newest generation first; tokens are merged and rendered as `syn-*` classes; the code font's bold/italic faces load up front | Opening a 58-block step spent ~200 ms in Shiki on the main thread; late faces re-laid out every line |
| 2026-10-04 | impl | Diff page: off-screen files use `content-visibility` and hunks are highlighted only near the viewport (instead of line virtualization, D11.5); deep links force the target open and re-check the landing each frame; Wrap lines is on below 1600 px (`himyc-diff-wrap`); "Part of …" labels get their own column; a file's step numerals say "Step 03 · …" | bolt long tasks ~330 → ~80 ms; labels never cover code |
| 2026-10-04 | impl | A changed block that no annotation, prose or triage summary explains gets a factual note "Not summarised: +A −D lines in `file`." (source "summary") | The guarantee of a note on every block holds without model triage |
| 2026-10-04 | impl | Starting and ending runs: local inputs are checked synchronously in POST /api/stories (400 in words; GitHub inputs pass through); Try again is a new job from the stored browser request (POST /api/jobs/:id/retry {allowLarge?}, 409 for CLI runs) reusing cached stages; browser wording for endings (CHANGE_TOO_LARGE with {lines, units, limit}, "Stopped by you", a declined consent is CANCELLED {declined}); git always runs with `-c core.fsmonitor=false` | Errors where the input is typed, calm endings that say what to do; the browser can now make git run in any folder |
| 2026-10-04 | impl | Consent preview: Engine.preview() takes the chosen models and fills the change, the models with versions and roles, changedLines and an optional lineLimit (additive, no STORY_SCHEMA_VERSION bump); the browser and the CLI show the same rows (Change, Sent to, Size, with a warning above the limit); a local range of several commits is named "<n> commits, up to “subject”" | The owner must see which model gets the code, and that a big change will stop, before Send |
| 2026-10-04 | impl | Library: a newer run of the same story id replaces an older failed or consent-waiting card, and GET /api/stories/:id prefers the saved story; a run stopped for its size carries `LibraryItem.waitingForSize` (additive) and shows "Waiting for your OK" without the failure mark; repository filters key on the full path when two folders share a name and label them parent/name; the open library re-lists on focus and visibility and every 20 s when idle | Review: duplicate cards, a contradictory "Failed" card, merged repositories, stories started elsewhere not appearing |
| 2026-10-04 | impl | Repository names: the story header and `himyc ls` use libraryRepo() (folder name or owner/repo, full path as tooltip, ellipsis when long), never a split of describeSource(); `himyc ls` prints repository, change and models | A folder with a space was cut ("LUNCH"), and ls lines could not be told apart |
| 2026-10-04 | impl | Claude Code status: `loggedIn: false`, method none or a non-zero exit is logged out; an empty answer, an unspawnable check or no exit code (timeout) is "login not confirmed", shown neutrally; a 401 is worded once (STALE_LINK in data/source.ts) | Never call a working setup broken; one name for a stale link on every page |
| 2026-10-04 | impl | One page frame (`.page-frame`/`.page-title` in base.css, left-aligned with the brand); one `.control` style for toggles and switches (sentence case, the pressed one underlined in the accent), caps only for kickers and labels; every page sets its tab title (usePageTitle) | Pages and controls of one kind look alike; tabs say what they hold |
| 2026-10-04 | impl | Markdown export fits a PR description: whole → shorter snippets → noted lines ±2 → notes as `path:line — note` without code → first N notes per step, the first that fits wins; "fits a pull request description" only at ≤ 65,536 characters; the seven answers become "In short" and each step's code folds into `<details>` | A 255-change commit still produces a usable description |
| 2026-10-04 | impl | Export privacy: offline pages (reader, engine, CLI) and Markdown carry shareableStory() — the repository's folder name, authors without emails, no costs or tokens; the JSON keeps everything and its dialog says so; shared helpers live in @himyc/schema export.ts; offline Diff mode is a history entry (`#diff`); `himyc export` asks only in a TTY | A file sent to a teammate leaks no local paths or emails |
| 2026-10-04 | impl | Theme tokens `--focus`, `--mark-ui`, `--on-mark-ui` keep non-text contrast ≥ 3:1 (WCAG 1.4.11); theme previews load their fonts only on hover/focus and a switch waits ≤ 300 ms for the faces; offline pages keep the choice per story id and offer only themes sharing the exported font trio (a single one is a label, not a menu); the trigger ellipsizes ≤ 480 px | Opening the menu loaded 38 font files; one relayout per switch; no empty menus |
| 2026-10-05 | impl | Token use (owner: "minimum token usage without compromising the quality"): advisory checks never start a repair round; they ride along in a repair that a hard problem needs anyway, and what is left is a small follow-up call: `present:<C>:notes` (only the code of the hunks without a note, returns only new notes) and one `assemble:shorten` for every over-cap text of the story (keys, max/target, `{{tokens}}` kept); a follow-up that fails keeps the fallback (summary notes, fitting) unless the run was cancelled | A repair is a second full call (~24k tokens on the bolt demo) for a gap a 3.5k call fills; fixing advice alone never justified it |
| 2026-10-05 | impl | Effort caps for narrow calls only (`capEffort`: lowers, never raises; unset effort = Claude Code's default, treated as high): synthesis and the notes follow-up ≤ high, shorten = low; structure, narrative, steps and investigation keep the chosen effort; bylines (reader, CLI summary) and library cards show the highest effort per model (`highestEffort`, LIBRARY_CARD_VERSION 3) | Thinking is billed as output; the calls that write the story keep their reasoning |
| 2026-10-05 | impl | Investigation and questions: prompts ask for every read already known in one turn and for line ranges; `read_file` leaves out lines the same conversation was shown (a per-call tool session, `reread: true` to override); MCP tools carry `readOnlyHint`; sorting writes a rationale only for "other" units (PROMPT_VERSION 5) | Each tool round re-sends the whole conversation; rationale was written for every unit but shown only for set-aside ones |
| 2026-10-05 | impl | Usage is measured, not guessed: StageRecord gains `cachedInputTokens`, `turns`, `repaired` (additive); the Claude Code runner reads `num_turns` and logs the result's token counts; `himyc usage [story]` and a "Model use" summary line; the fake `claude` reports estimated counts and `HIMYC_FAKE_MEASURE` records prompt sizes | Savings in the normal path depend on the model (turns, thinking) and must be checked on real runs |
| 2026-10-05 | impl | Not done, to keep quality: one schema for all stages (would let stages share Claude Code's prompt cache, since tools come first in the cached prefix, but loosens each stage's structured output); a lower effort or Sonnet for the narrative and steps (left to the user's `--effort`/`--model`) | The owner's rule: no quality loss |
| 2026-10-05 | impl | Run page "Models" column: the chosen models per role, the calls answering now (model, effort, purpose, activity, time, API retries) and the calls so far, from a new `call` JobEvent (ModelCall: running/done/failed/stopped/cached, latest per call kept for replay); `describeCall()` names calls in words | Owner could not tell which model was working behind the scenes |
| 2026-10-05 | impl | Failures say why: the runner's timeout reports what Claude Code was doing (never started, quiet for N min, still thinking/writing with N characters, API retries with the last error), its stderr tail and log file; the pipeline adds the call and model (`details.call`, `details.model`); the page and the CLI list them (`failureFacts()`); a failed job aborts its sibling calls; `HIMYC_CALL_TIMEOUT_MS` sets the per-call limit | Owner saw only "Claude Code took too long to answer" on sorting, and a parallel call kept spending the plan after the failure |
| 2026-10-05 | owner | **No Haiku, and one global model setting**: models and effort are chosen once (Settings page, `himyc settings`, `<data dir>/settings.json` `models`: main, light, questions); sorting and questions follow the analysis model and its effort unless set; defaults are Opus everywhere; Haiku is not offered and is refused (`isExcludedModel`); the per-story picker, the per-question picker and `--light-*` flags are gone (`--model/--effort` remain as one-run overrides); GET/PUT /api/settings | Owner: "it should not use Haiku for anything at all … a setting where I can choose models and levels globally" |
| 2026-10-05 | owner | **UI v2: Mantine, light/dark, Inter** — owner override of `.plan/08-design-language.md`: the book look (serif type, paper colors, 15 themes, structure by thin rules) is replaced by a professional application UI built on Mantine v9 (+ Tabler icons): cards, panels, buttons, tabs, badges, alerts; Inter for UI and prose, JetBrains Mono for code; two schemes (light, dark) plus System, Mantine following the app's theme store; `apps/web/DESIGN.md` is the guide | Owner: "everything is mixed up … choose the best css framework … from ai slop to a professional application" |
| 2026-10-05 | owner | **Notes never explain code comments**: the present prompt says so; a note anchored on a comment line (`isCommentLine`) is dropped after the call, comment-only hunks need no note and are not asked for in the follow-up (PROMPT_VERSION 6) | Owner: "comments are already explaining it, explaining the comment itself is overkill" |
| 2026-10-05 | owner | **Explain the tests** setting (`settings.json` `explainTests`, default off; Settings page switch, `himyc settings --explain-tests on/off`, PUT /api/settings `{explainTests}`): off sets `test-file` units aside before sorting with "Tests are not explained", moves units sorted as tests to Other, and the egress preview counts them as not sent (`testsSetAside`) | Owner: "If it's off, no need to annotate and explain the tests" |
| 2026-10-05 | impl | **UI v2 story reader**: compact header (badges + facts with icons, 22 px headline, Export); the outline is a 240 px sidebar from 1400 px wide (a row of steps below that: beside a sidebar a 1280 px window leaves a Split diff under 36 columns, and Kotlin then breaks inside names); the pager sits at the foot of the explanation; diff blocks are cards (one card per run of hunks of a file) with a file header, Auto/Split/Unified once per pane, notes as accent badges and an inline callout card; evidence markers are icons with a tooltip. Tests that assumed split diffs at 1440 px now use 1920 px | Owner: "AI slop … nothing reads as distinct sections" |
| 2026-10-05 | impl | **UI v2 Diff page and export**: the file list is a sticky panel of rows (name, dimmed folder, step badge, +/−) and All / Story / Other now filters the list as well as the page; files are cards with sticky headers, a fold chevron and a step badge back to the story; set-aside files start folded; Wrap lines is a Switch; Export is a button with a Menu, the privacy summary a Modal with a facts table; the offline page's "Offline copy" matches | Owner: structure by surfaces, not lines |
| 2026-10-05 | owner | **ASD-STE100 Simplified Technical English** for every text a reader sees: the rules (`STE` in prompts.ts) are part of every system prompt — PREAMBLE (all stages and follow-ups) and QUESTION_SYSTEM; code names and verbatim quotes are exempt; a test checks every call carries them (PROMPT_VERSION 7) | Owner: "everything in ASD-STE100 Simplified Technical English … every single prompt must include that" |
| 2026-10-05 | owner | **Who it affected = who + user flow**: `problem.affected` names who is impacted in one sentence, then (when the problem shows in a flow a person goes through) the flow as a "- " list — person's action, system's reply with real services and screens, the step where it fails; skipped for problems outside a user flow. No schema change (affected is RichText); the CLI summary prints only the first paragraph | Owner: "it should tell me who is impacted and explain the things in a user flow" |
| 2026-10-07 | owner | **Exported pages are listed, not imported** (Epic 16 D16.7): folders to watch (`settings.json` `exportFolders`; Settings page, `himyc settings --watch/--unwatch`); `GET /api/pages` lists the `.html` pages himyc exported directly in them (4 KB generator-line check, one card per file cached in `pages-index.json` by mtime+size, a loose card for other versions); `POST /api/pages/:id/open` opens the file with the OS's default app, by listed id only; the page is never served from the engine's origin | Owner: "just a shortcut" — each page keeps its own reader, so no migration, no duplicate ids, no copies; serving it from localhost would hand a crafted page the tab's launch token |
| 2026-10-08 | owner | **Diagrams say which application owns each component, and long end-to-end flows are sequences**: every diagram node in the stage IR has `group` (the application, service or library, named as the code or repository names it, the same in every diagram); the story keeps them as `DiagramSpec.groups` (no schema change); the reader draws a dashed region with the name around each group (ELK compound nodes) and names the owner in hover titles and the text alternative; `sequence` (≥ 3 participants, ≥ 5 messages, ≤ 8 participants accepted) has its own layout with lifelines and numbered messages; edge labels get a solid background; Mermaid export uses subgraphs and `sequenceDiagram` + `box`; PROMPT_VERSION 8 | Owner: "I don't know if this is inside of Menu app or restaurant service … if it's too complicated then it can create a sequence diagram (not for basic flows though)" |
| 2026-10-09 | owner | **A repository over 1 GB is not cloned unasked**: before the first clone of a GitHub repository, `GET /repos/{owner}/{repo}` gives its size (`size` in KB; no answer means clone); above 1 GB (`DEFAULT_MAX_CLONE_KB`) the run stops with `REPO_TOO_LARGE` (`details {owner, repo, sizeKb, limitKb}`). The run page opens a dialog: *Clone it anyway* (retry with `cloneLarge`, CLI `--clone-large`) or *Use a copy on this computer*: the user browses to the folder, `POST /api/locate {source, folder}` finds the change there by its commit ids from the GitHub API (read-only, no fetch; a pull request becomes a `local-range` from its merge base to its head, a merged one may be its merge commit; `enrichedFrom` keeps the link), shows the title and latest commits and asks "Would you like to get a story from this change?"; yes starts an ordinary run on the local range. A missing commit says what to fetch (`git fetch origin pull/N/head`) | Owner: "the repo is so big and it doesn't make sense to clone it … ask in the pop up … then find the change from commit ids and ask again" |
| 2026-10-31 | impl | **Test gaps closed; known bugs pinned with `it.fails`**: 42 new test files (unit tests for CLI helpers, web logic modules, server/sources/schema/models branches; inventory golden + seeded round-trip + per-language tests; pipeline stage validators, prompt lint, golden run). Each bug found is an `it.fails` test plus a "Fix:" TODO in its epic, so fixing it turns the test red until the marker is removed. Golden files use `.snap` (JSON written by Vitest, kept out of Biome formatting); update with `vitest run -u` | A failing test per known bug keeps the bug visible without breaking `pnpm check` |
| 2026-10-31 | owner | **Public release prep**: MIT license, SECURITY.md (GitHub private vulnerability reporting), CONTRIBUTING.md, README with the logo; private project names in examples, fixtures and docs replaced with neutral ones (`bolt`, `menu-app`), so the prompt example changed (PROMPT_VERSION 9). Git history still has the old names | The repository is going public |
