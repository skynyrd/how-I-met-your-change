# Decisions & Assumptions

This file is the **single source of truth for product and architecture
decisions**. Epics reference these IDs. When a decision is made, update its
status, record the answer and the date, and update the affected epics.

Status legend: 🟡 OPEN (needs product-owner input) · 🟢 DECIDED ·
⚪ ASSUMED (default chosen by the planner; override any time)

## Open decisions (need your input)

### Q1 🟡 Audience & distribution
Who is this for?
- **a)** A personal tool for you only
- **b)** An open-source tool that others install and run locally with their
  own credentials
- **c)** A commercial product

Why it matters: it shapes the Claude Code runner (Anthropic frames
subscription use as "ordinary, individual usage"; products that run Claude
Code fall under extra conditions) and "Sign in with ChatGPT" eligibility
(self-serve only for open source). It also sets the license and how much
onboarding polish is needed.
Affects: 06, 13, 15. **Recommendation: b**, or a now and b later. Either way,
the subscription runners only ever drive each user's *own* installed CLI.

### Q2 🟡 Deployment shape
- **a)** Local-first: `npx himyc <url>` starts a local engine and opens the UI
  in your browser
- **b)** Desktop app (Tauri/Electron) wrapping the same engine
- **c)** Hosted web app

Why it matters: only a) and b) can use your Claude subscription (via your
local Claude Code), local models, and local repos without sending private
code to a server we run. c) is API-key only and needs server-side security
for private code.
Affects: 02, 04, 06, 13, 15. **Recommendation: a**, designed so b and c stay
possible later.

### Q3 🟡 AI execution modes for the MVP (multi-select)
See [`research/ai-execution.md`](./research/ai-execution.md) for evidence.

| Option | What it is | Recommendation |
|---|---|---|
| A/B/C | Anthropic, OpenAI, Gemini **API keys** (one unified client) | ✅ MVP |
| D | OpenRouter (one key, many models) | optional |
| E | **Local models** (Ollama / LM Studio / llama.cpp) | ✅ MVP (privacy mode) |
| F | **Claude Code CLI using your Claude plan** (we spawn your installed, logged-in `claude`; locked down; personal use; visible caveat) | ✅ MVP as opt-in |
| G | Codex CLI/SDK using a ChatGPT plan | optional |
| H | GitHub Copilot SDK using a Copilot plan | optional |
| I | "Sign in with ChatGPT" OAuth | phase 2 |
| J | **Run inside Claude Code** (plugin + MCP; Claude Code drives, the browser renders) | phase 2 (cleanest subscription path, more work) |

Sub-question: **do you have, or would you get, any API key** (Anthropic,
OpenAI or Gemini) for development and evals? Running the eval corpus
repeatedly through a Claude *plan* would eat your usage limits.
Affects: 06, 07, 12, 13, 14, 15.

### Q4 🟡 Change sources in the MVP
- **a)** GitHub **PRs and commits** (and compare URLs), via a pasted URL.
  Same pipeline for all of them.
- **b)** Public repositories only, or **private too**?
- **c)** **Local repositories** (`himyc .`, `himyc HEAD~1`,
  `himyc main..feature`)?

Recommendation: a + private + c. With the git-based ingestion design,
private repos and local repos cost very little extra.
Affects: 04, 13, 15.

### Q5 🟡 GitHub authentication
- **a)** None: public only. Metadata is rate-limited to roughly 60 requests
  per hour.
- **b)** Reuse what you have: `GITHUB_TOKEN`/`GH_TOKEN`, `gh auth token`, or
  a pasted fine-grained read-only token
- **c)** GitHub OAuth device flow ("Connect GitHub" button; needs a
  registered OAuth app)
- **d)** GitHub App

Recommendation: **b** for the MVP, c later.
Affects: 04, 13, 15.

### Q6 🟡 Navigation model of the story
- **a)** Chapters + **scrollytelling**: prose scrolls; a sticky code/diagram
  "stage" updates beside it; there's a chapter rail; it falls back to
  long-form on narrow screens
- **b)** **Paged scenes**: one full-viewport scene at a time, moved with
  arrow keys, keynote/exhibition-like
- **c)** **Pure long-form** article: code and diagrams inline between
  paragraphs

Recommendation: **a**.
Affects: 08, 09, 11.

### Q7 🟡 Persistence & sharing
- **a)** Ephemeral: cache only, no library UI
- **b)** A **local library** of past stories (reopen instantly, regenerate
  with another model)
- **c)** b + **export a story as a self-contained HTML file** to share with
  teammates. No server needed; the architecture already allows it.

Recommendation: **b** in the MVP. c as the first post-MVP feature, unless
sharing is central for you.
Affects: 02, 09, 15.

### Q8 🟡 How far beyond the diff may the AI look?
- **a)** Only the diff, the enclosing code, and PR/commit/issue text
- **b)** a + **deterministic retrieval** from the repo at head (definitions
  and usages of mentioned symbols, related tests). Better answers, but more
  code is sent to the provider.
- **c)** b + **agentic exploration** (the model gets read-only tools over the
  cloned repo). Best answers, highest complexity and prompt-injection risk.

Recommendation: **a for story generation, b for questions**. c is
post-MVP and API-runner only.
Affects: 05, 07, 12, 13.

## Assumptions (defaults chosen by the planner; override any time)

| ID | Assumption | Affects |
|---|---|---|
| A1 ⚪ | Default reader: a competent developer unfamiliar with this area of the codebase. One depth level in the MVP; a "familiarity" setting later. | 01, 07 |
| A2 ⚪ | Desktop-first (≥ 1280 px); tablet/phone get a readable long-form fallback. | 08, 09 |
| A3 ⚪ | Stack: TypeScript, Node ≥ 22, pnpm workspaces, React 19 + Vite, Hono, Zod 4, Vercel AI SDK v7 (API runners), Shiki, ELK.js, web-tree-sitter, Vitest, Playwright, Biome, CSS Modules (**no Tailwind/shadcn**). | 02, all |
| A4 ⚪ | English UI and English stories in the MVP. | 07, 15 |
| A5 ⚪ | Linked context = PR body, commit messages, same-repo linked issues. No review comments, no Jira/Linear in the MVP. | 04, 07 |
| A6 ⚪ | No telemetry, no accounts, single local user. | 02, 13 |
| A7 ⚪ | Size targets: excellent up to ~2k "relevant" changed lines; supported up to ~8k via map-reduce; beyond that, warn and confirm. | 05, 07 |
| A8 ⚪ | npm package `how-i-met-your-change`, CLI binary `himyc`. | 02, 15 |
| A9 ⚪ | github.com only in the MVP (GitHub Enterprise / GitLab later; interfaces stay host-agnostic). | 04 |
| A10 ⚪ | Stories are generated on demand. No background pre-generation, no PR webhooks (consistent with "no CI integration"). | 02, 07 |

## Decision log

| Date | ID | Decision | Notes |
|---|---|---|---|
| 2026-10-03 | — | Plan drafted; Q1–Q8 opened | Research in `research/ai-execution.md` |
