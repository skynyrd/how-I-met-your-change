# Epic 06 — Model Runtime (ModelRunner abstraction & providers)

> Status: DECIDED SCOPE. Q3 → **Anthropic only for the MVP**: the
> `claude-code-cli` runner (the user's Claude plan) and the `anthropic-api`
> runner (API key). Q8 → runners must support a **read-only repository tool
> loop**. Background: [`research/ai-execution.md`](./research/ai-execution.md).

## Purpose

Isolate *how* a model is executed from *what* the product asks of it. The
pipeline (Epic 07) and Q&A (Epic 12) request work by **role**. A router maps
roles to a runner and a model. Runners hide whether the call goes to the
Anthropic API or to the user's own Claude Code CLI on their plan. More
vendors can be added later without touching product code.

## Scope

In scope (MVP):
- The `ModelRunner` interface, plus capability and egress metadata
- Structured output strategy and the shared validate/repair loop
- **Read-only tool loop** (`RepoTools`) for agentic investigation (Q8)
- `ModelRouter`: role → (runner, model), with profiles
- **`ClaudeCodeCliRunner`** (primary for the product owner) and
  **`AnthropicApiRunner`**
- Detection/status, usage and latency accounting, cancellation, retries,
  concurrency
- Contract tests and recorded fixtures

Later (designed for, not built): OpenAI / Gemini / OpenRouter API runners,
an OpenAI-compatible local runner (Ollama), Codex, Copilot SDK, "Sign in
with ChatGPT", and the "run inside Claude Code" bridge runner. Their notes
are kept at the end of this file.

Out of scope: prompts and product logic (Epic 07/12), the secrets backend
(Epic 13), the settings UI (Epic 15).

## Layering

```
pipeline / qa   ── role: "analysis" | "writing" | "questions" | "light"
      │
ModelRouter     ── profile → { role → runnerId + model + params }
      │
ModelRunner     ── generateObject / generateText / streamText  (+ optional tools: RepoTools)
      │
      ├── AnthropicApiRunner   (AI SDK v7 + @ai-sdk/anthropic; tool loop in-process)
      └── ClaudeCodeCliRunner  (spawn user's `claude -p`; tools via our local MCP server)
                                             │
                     RepoTools (read_file / grep / list_dir / find_symbol over git objects @ base/head)
```

The product-level API from the brief (`analyzeChange`, `answerQuestion`)
lives in `pipeline`/`qa` as `StoryAnalyst`, on top of this.

## Interface (sketch)

```ts
type Role = 'analysis' | 'writing' | 'questions' | 'light';

interface RunnerInfo {
  id: 'anthropic-api' | 'claude-code-cli' | string;
  label: string;                         // "Claude Code (your Claude plan)"
  mechanism: 'api-key' | 'local-cli' | 'oauth' | 'local-model' | 'bridge';
  billing: 'metered-api' | 'user-subscription' | 'free-local';
  egress: { leavesMachine: boolean; recipient: string; policySummary: string; policyUrl: string };
  structuredOutput: 'native-strict' | 'native-best-effort' | 'prompt-and-validate';
  supportsTools: boolean;
  streaming: boolean;
  caveat?: string;
}

interface RunnerStatus { available: boolean; authenticated: boolean | 'unknown'; detail: string; fix?: string }
interface ModelInfo { id: string; label: string; contextTokens?: number; tier?: 'frontier' | 'balanced' | 'fast' }

interface GenerateBase {
  model: string; system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxOutputTokens?: number; temperature?: number;
  signal: AbortSignal; timeoutMs?: number;
  cacheHints?: { stablePrefixChars?: number };
  tools?: { repo: RepoToolsHandle; budget: ToolBudget };   // Q8: optional read-only investigation
  meta: { storyId?: string; stage: string };
}

interface ModelRunner {
  info: RunnerInfo;
  status(): Promise<RunnerStatus>;
  listModels(): Promise<ModelInfo[]>;
  generateObject<T>(req: GenerateBase & { schema: ZodType<T>; schemaName: string }):
    Promise<{ value: T; usage: Usage; toolTrace?: ToolCallRecord[] }>;
  generateText(req: GenerateBase): Promise<{ text: string; usage: Usage; toolTrace?: ToolCallRecord[] }>;
  streamText(req: GenerateBase): AsyncIterable<{ delta: string } | { tool: ToolCallRecord } | { done: true; usage: Usage }>;
}

interface Usage { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number;
                  costUsd?: number; costKind: 'metered' | 'subscription-estimate' | 'free'; durationMs: number }
```

### RepoTools (Q8 — read-only investigation)

Implemented once in the engine (backed by Epic 04's `FileAccessor` over git
objects) and exposed to both runners:

| Tool | Input | Output | Limits |
|---|---|---|---|
| `read_file` | `{path, side: 'base'\|'head', startLine?, endLine?}` | numbered lines | ≤ 400 lines per call |
| `grep` | `{pattern, side, pathGlob?}` (literal or simple regex) | `path:line: text` hits | ≤ 50 hits |
| `list_dir` | `{path, side}` | entries | ≤ 200 entries |
| `find_symbol` | `{name, side}` | definitions (tree-sitter) + top usages | ≤ 20 |

- **Read-only and sandboxed by construction.** No filesystem, shell or
  network. Only git objects at the story's base and head SHAs.
- A `ToolBudget` (`maxCalls`, `maxBytes`) is enforced by the engine. When
  it's exhausted, tools return "budget exhausted, answer with what you have".
- Every call is recorded (`ToolCallRecord {tool, args, bytes}`) for the
  egress log (Epic 13) and for provenance.
- Files read through tools get context `FileId`s (`X1`, `X2`, …) so models
  can cite them (Epic 03).

### Profiles & routing

```jsonc
{
  "activeProfile": "claude-plan",
  "profiles": {
    "claude-plan": { "runner": "claude-code-cli",
                     "roles": { "analysis": "opus", "writing": "opus", "questions": "sonnet", "light": "haiku" } },
    "claude-api":  { "runner": "anthropic-api",
                     "roles": { "analysis": "claude-opus-5-5", "writing": "claude-opus-5-5",
                                "questions": "claude-sonnet-5-5", "light": "claude-haiku-4-5-20251001" } }
  },
  "investigation": { "enabled": true, "maxCalls": 25, "maxBytes": 400000 }
}
```

The MVP UI chooses one profile. Per-role models are editable in an
"Advanced" panel. Defaults are tuned by evals (Epic 14, A11).

## Important design decisions

- **D6.1** Runners are generic. No story prompts or story types live in
  `packages/models`.
- **D6.2** Structured output is **always validated by us**: native schema
  mode → parse → Zod → one targeted repair round → `MODEL_OUTPUT_INVALID`.
  Epic 07 adds semantic validation (IDs exist, coverage) through the same
  hook.
- **D6.3** Schemas sent to models are the **portable subset** (Epic 03).
- **D6.4** **We never touch Claude credentials.** The CLI runner spawns the
  user's installed, unmodified `claude`, which uses its own login. We never
  read token files or keychain entries, and never accept a pasted
  subscription token (`CLAUDE_CODE_OAUTH_TOKEN` / `setup-token`). This
  matches Anthropic's legal page: developers may not "collect, store, or
  intermediate Claude.ai credentials", but the restrictions don't "prevent
  an end user from signing in to the unmodified Claude Code binary with
  their own Claude subscription".
- **D6.5** **The CLI runner is locked down:**
  - It runs in a fresh, empty temp directory, **never** in the analysed
    repo (repo `.claude/settings.json` hooks or `.mcp.json` would execute).
  - All built-in tools are disabled. The *only* tools are our RepoTools,
    via an MCP server we pass explicitly.
  - Prompts go over stdin, not argv.
- **D6.6** **One tool implementation, two transports.** The API runner runs
  the tool loop in-process (AI SDK `tools` + `stopWhen` step limit). The
  CLI runner gets the same tools through a **local stdio MCP server**
  (`himyc mcp-tools --story <id> --budget …`) declared with
  `--mcp-config` + `--strict-mcp-config`.
- **D6.7** Concurrency per runner (default API 4, CLI 2), enforced by the
  router.
- **D6.8** Every result carries `Usage`. For the CLI runner, cost is
  Claude Code's `total_cost_usd`, labelled a *subscription estimate*.
- **D6.9** Use the Vercel AI SDK v7 (`ai`, `@ai-sdk/anthropic`) for the API
  runner, behind our interface. Do **not** use the community
  `ai-sdk-provider-claude-code`: it routes through the Agent SDK, which
  Anthropic says products must use with API keys.
- **D6.10** On the API runner, use **prompt caching** for the stable prefix
  (system + story context). This matters for Q&A follow-ups and for
  per-concept S7 calls that share context.

## Runner specifications

### ClaudeCodeCliRunner (MVP, primary) — uses the user's Claude plan
- **Detect:** `claude --version`; `claude auth status` (JSON `authMethod`:
  `claude.ai` → plan billing; `api_key` → Console billing; show which).
  Require a minimum version that supports `--json-schema`.
- **Invocation** (probe each flag at startup; see the spike TODO):
  ```
  cwd = <fresh empty temp dir>
  claude -p
    --output-format json                     # or stream-json for Q&A
    --json-schema '<portable schema>'        # result in .structured_output
    --model <opus|sonnet|haiku|full id>
    --system-prompt-file <tmp>               # our stage prompt replaces Claude Code's default
    --tools ""                               # no built-in tools (no Bash/Read/Edit)
    --mcp-config <tmp mcp.json>              # only our RepoTools server (when investigation is on)
    --strict-mcp-config                      # ignore user/project MCP servers
    --allowedTools "mcp__himyc__*"           # pre-approve our read-only tools (no prompts in -p)
    --disable-slash-commands
    --no-session-persistence
    --max-turns <budget.maxCalls + 2>
  stdin = user prompt (instructions + context pack), ≤ 10 MB
  ```
- **Isolation from user config:** prefer `--safe-mode` (no CLAUDE.md,
  hooks, plugins or skills, while auth keeps working), **if** it still
  honors an explicit `--mcp-config`. Otherwise use `--setting-sources ""`
  plus `--strict-mcp-config` plus `--disable-slash-commands`. Decide by
  spike.
- **Never** pass `--bare`: it ignores subscription login. Detect the
  announced future change where `--bare` becomes the `-p` default (auth
  error while `auth status` reports logged in). Show a clear message and
  suggest the API runner.
- **Parse:** `structured_output`, `result`, `usage`, `total_cost_usd`,
  `is_error`/`subtype`. Map errors: auth, plan/rate limit, overloaded,
  invalid schema, max turns.
- **Streaming (Q&A):** `--output-format stream-json --verbose
  --include-partial-messages`, reading `text_delta` events and tool-use
  events (shown as "reading `PaymentService.ts`…").
- **Abort:** SIGINT, then SIGTERM after a grace period. Clean up the temp
  dir.
- **One-time notice** in Settings/onboarding: "Uses your own Claude Code
  login and your plan's usage limits. Intended for personal use. Anthropic's
  policy on scripted use has changed several times in 2026" (with links).

### AnthropicApiRunner (MVP)
- Key from the secrets store (Epic 13) or `ANTHROPIC_API_KEY`.
- Structured outputs (`output_config.format` json_schema, strict).
- Tool loop: AI SDK `tools` with `stopWhen: stepCountIs(budget.maxCalls)`.
  The final answer is forced into the structured schema.
- Prompt caching, streaming, and usage with metered cost (pricing table in
  config, sourced from the Anthropic pricing page with a `lastVerified`
  date).
- Model list: curated defaults (Opus 5.5, Sonnet 5.5, Haiku 4.5, Fable
  5.1), plus optional live listing.

## Dependencies

- Upstream: Epic 02 (layout, errors), Epic 03 (portable schemas; context
  `FileId`s), Epic 04 (`FileAccessor` for RepoTools), Epic 05 (tree-sitter
  for `find_symbol`), Epic 13 (secrets, egress copy).
- Downstream: Epic 07, Epic 12, Epic 14 (fake runner), Epic 15 (settings
  and onboarding).

## Risks / open questions

- **Policy volatility for the CLI runner** (see research). Mitigation:
  isolated runner, a visible caveat, re-verification before relying on it,
  and the API runner as a ready alternative.
- **Flag drift:** `--safe-mode` vs. `--mcp-config` interaction, the
  `--json-schema` + tool-turn interplay, and a future `--bare` default.
  Mitigation: a capability probe and a spike (below).
- **Billing classification:** reports of official-CLI calls being billed as
  "extra usage". The spike must confirm that a locked-down call with a
  replaced system prompt bills to the plan.
- **Latency:** CLI process start plus an agent loop per call. Mitigation: the
  `compact` execution plan (Epic 07) and parallelism of 2.
- **Plan limits:** a story takes ~6–12 model calls plus investigation. Show
  plan-limit errors clearly. Cached stages make resume cheap.

## TODO

### Core
- [x] `packages/models`: interfaces, typed errors (`PROVIDER_*`,
      `MODEL_*`), `Usage` aggregation
- [x] Structured-output engine (native → parse → validate → repair → error)
      with fake-runner tests
- [x] JSON extraction fallback for `prompt-and-validate` mode
- [ ] Portable-schema transformer and snapshot tests per runner
- [x] `ModelRouter`: profiles, roles, semaphores, cancellation
- [ ] Retries (429/5xx/overloaded with backoff and `retry-after`), timeouts
      (structured 180 s, first token for Q&A 60 s)
- [x] Accounting records for `ChangeStory.provenance`
- [x] Advisory checks (`advise` on `generateObject`, 2026-10-04): asked for
      in the one repair round like `validate`, accepted afterwards; if the
      repair breaks a hard rule the first answer is kept
- [x] Advisory checks never start a repair round (2026-10-05): listed only
      in a repair a `validate` problem needs anyway; callers fill what is
      left with small follow-up calls
- [x] Effort caps (2026-10-05): `router.for(role, { effortCap })` and
      `capEffort()` lower the effort of narrow calls, never raise it
- [x] Usage (2026-10-05): `Usage.turns` and `cachedInputTokens` from Claude
      Code's result event; token counts in the diagnostics log
- [x] Tool sessions (2026-10-05): `ToolDef.run` gets a per-conversation
      session map (RepoTools use it so `read_file` never repeats lines); MCP
      tools carry `readOnlyHint`
- [x] Served model (2026-10-04): the Claude Code runner reads the model
      from the init event and returns it as `servedModel` (objects, text,
      activity events, diagnostics log); `ModelRouter` reports it through
      an `onServed(requested, served)` hook
- [x] Model names with versions everywhere (`modelLabel()`); aliases are
      labelled with what they resolve to — `LATEST_MODELS` shipped table,
      updated from served models in `<data dir>/models.json`

### RepoTools (Q8)
- [x] Tool definitions (Zod input schemas, output formatting) in a
      runner-agnostic module
- [x] Implementations over `FileAccessor` (`git show`, `git grep` on
      tree-ish, `git ls-tree`) and `find_symbol` via Epic 05 tree-sitter
- [x] Budget enforcement, call recording (`ToolCallRecord`), and context
      `FileId` assignment
- [x] Path normalization and sandbox tests (no `..`, no absolute paths,
      only known SHAs)
- [x] MCP server exposing the same tools for the CLI runner — implemented
      as an in-process Streamable-HTTP server (`McpToolServer`), not a stdio
      subprocess; see the decision log
- [ ] Note (2026-10-03): flags verified against Claude Code 2.1.288 without
      model calls. `--help` omits `--system-prompt-file` and `--max-turns`,
      but both are accepted. Still unverified: whether `--safe-mode` keeps
      explicit `--mcp-config` servers (the runner falls back to
      `--restricted` automatically) — confirm in the spike

### ClaudeCodeCliRunner
- [x] **Re-verify** Anthropic's legal, headless, CLI-reference and support
      pages. Record the date in `research/ai-execution.md`
- [ ] **Spike** (½–1 day), documented in `research/claude-code-spike.md`:
  - [ ] `--json-schema` works with `--tools ""` and with MCP tools; the
        structured result arrives after tool turns
  - [ ] `--safe-mode` vs. `--mcp-config` / `--allowedTools` behavior
  - [ ] Locked-down calls with `--system-prompt-file` bill to the plan
        (check usage on claude.ai), not "extra usage"
  - [ ] Typical latency per call (cold start, short prompt, 50k-token
        prompt)
- [x] Detection: version, `auth status`, minimum version, capability probe
- [x] Spawn wrapper: temp cwd, flags, stdin prompt, MCP config file,
      abort, stdout parse, stderr capture, cleanup
- [x] Streaming for Q&A via `stream-json`, including tool-use progress
      events
- [x] Error mapping and user copy
- [ ] One-time caveat notice (copy with Epic 13)

### AnthropicApiRunner
- [ ] AI SDK v7 + `@ai-sdk/anthropic` client; key from the secrets store
      or env
- [ ] Structured output via `Output.object`, tool loop with `stopWhen`,
      streaming
- [ ] Prompt caching on the stable prefix
- [ ] Pricing table with `lastVerified`, and metered cost computation
- [ ] Curated model list

### Plumbing
- [x] `GET /api/providers` (info, status, models) and `himyc doctor`
      output for both runners
- [ ] Settings schema (profiles, roles, investigation budget) with
      defaults (Epic 02 store)

### Tests
- [x] Fake runner (scripted outputs, scripted tool calls) for pipeline, Q&A
      and UI tests
- [ ] Contract suite (both runners): simple object; every Epic 03 stage IR
      schema; a tool-loop task ("find where X is defined, then answer");
      cancellation; malformed-output repair
- [ ] Recorded fixtures for the API runner; live tests opt-in via
      `ANTHROPIC_API_KEY`
- [ ] Fix: `ModelRouter` stores concurrency limits under the runners-map
      key but reads them by `runner.info.id` (`router.ts:111` vs `:128`);
      `for()` crashes when they differ (`it.fails` in `test/router.test.ts`)
- [x] A fake `claude` binary on PATH emitting recorded JSON / stream-json
      (including tool turns) for the CLI runner tests

## Definition of done

- Every pipeline stage and the Q&A flow run through either runner without
  code changes, with or without RepoTools.
- Both runners pass the recorded contract suite in CI and the live suite
  locally.
- Settings show each runner's mechanism, billing, data recipient and
  caveat accurately.

## Later runners (not in MVP — keep the interface compatible)

| Runner | Notes from research |
|---|---|
| OpenAI / Gemini / OpenRouter API | Same AI SDK client; Gemini free tier needs a training/human-review warning |
| OpenAI-compatible local (Ollama, LM Studio, llama.cpp) | JSON-schema constrained output; `egress.leavesMachine = false` on localhost |
| Codex (official `@openai/codex-sdk`) | ChatGPT-plan login; `outputSchema`; read-only sandbox, temp dir |
| GitHub Copilot SDK | Copilot plan; deny-all permission handler; `responseSchema` (preview) |
| Sign in with ChatGPT | OAuth PKCE; self-serve for open-source apps only |
| Bridge runner ("run inside Claude Code") | Our MCP server + plugin; Claude Code drives via `next_task` / `submit_result`; no MCP sampling |
