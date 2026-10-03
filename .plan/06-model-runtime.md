# Epic 06 — Model Runtime (ModelRunner abstraction & providers)

> Status: DRAFT. **Which runners ship in the MVP is decision Q3.** Read
> [`research/ai-execution.md`](./research/ai-execution.md) first. The
> interface below is the same whichever runners are chosen.

## Purpose

Isolate *how* a model is executed from *what* the product asks of it. The
pipeline (Epic 07) and Q&A (Epic 12) request work by **role**. A router maps
roles to a runner and a model. Runners hide whether the call goes to a
vendor API, a locally installed CLI that uses the user's subscription, a
local model, or a bridge into a Claude Code session.

## Scope

In scope:
- The `ModelRunner` interface plus capability and egress metadata
- Structured output strategies and the shared validate/repair loop
- `ModelRouter`: role → (runner, model), with profiles
- Runner implementations (subject to Q3). Candidates:
  - `ApiRunner` (Anthropic / OpenAI / Google / OpenRouter) over a unified client
  - `OpenAICompatibleRunner` (Ollama / LM Studio / llama.cpp / any
    compatible endpoint)
  - `ClaudeCodeCliRunner` (spawns the user's installed `claude`)
  - `CodexRunner` (official Codex SDK / `codex exec`)
  - `CopilotSdkRunner`
  - `BridgeRunner` (mode J: Claude Code drives us through MCP)
- Provider detection, status and model listing (feeds Settings and
  `himyc doctor`)
- Usage, cost and latency accounting. Cancellation, timeouts, retries,
  concurrency limits
- Contract tests and recorded fixtures

Out of scope: prompts and product logic (Epic 07/12), secrets storage
backend (Epic 13), settings UI visuals (Epic 15).

## Layering

```
pipeline / qa   ── asks for role "analysis" | "writing" | "questions" | "light"
      │
ModelRouter     ── profile → { role → runnerId + modelId + params }
      │
ModelRunner     ── generateObject / generateText / streamText   (no product knowledge)
      │
   ┌──┴───────────┬──────────────────┬──────────────────┬─────────────┬───────────────┐
ApiRunner   OpenAICompatible   ClaudeCodeCliRunner    CodexRunner   CopilotSdkRunner  BridgeRunner
(AI SDK v7)  (local models)    (spawn `claude -p`)    (Codex SDK)   (Copilot SDK)     (MCP task queue)
```

The user's sketch of `analyzeChange()` / `answerQuestion()` is the
**product-level** API. It lives in `pipeline` and `qa` as `StoryAnalyst`,
built on top of `ModelRunner`. Keeping runners generic is what lets
different stages use different models, and lets new runners appear without
touching product code.

## Interface (sketch)

```ts
type Role = 'analysis' | 'writing' | 'questions' | 'light';

interface RunnerInfo {
  id: string;                                   // 'anthropic-api', 'claude-code-cli', 'ollama', …
  label: string;                                // "Claude Code (your Claude plan)"
  mechanism: 'api-key' | 'local-cli' | 'oauth' | 'local-model' | 'bridge';
  billing: 'metered-api' | 'user-subscription' | 'free-local';
  egress: {
    leavesMachine: boolean;
    recipient: string;                          // "Anthropic", "OpenAI", "Google", "localhost"
    policySummary: string;                      // retention/training one-liner (Epic 13 copy)
    policyUrl: string;
  };
  structuredOutput: 'native-strict' | 'native-best-effort' | 'prompt-and-validate';
  streaming: boolean;
  caveat?: string;                              // shown in UI, e.g. the Claude Code policy note
}

interface RunnerStatus {
  available: boolean;                           // installed / reachable
  authenticated: boolean | 'unknown';
  detail: string;                               // "claude 2.x, logged in via claude.ai"
  fix?: string;                                 // "Run `claude auth login`"
}

interface ModelInfo { id: string; label: string; contextTokens?: number; outputTokens?: number;
                      tier?: 'frontier' | 'balanced' | 'fast'; }

interface GenerateBase {
  model: string;
  system: string;
  messages: { role: 'user' | 'assistant'; content: string }[];
  maxOutputTokens?: number;
  temperature?: number;
  signal: AbortSignal;
  timeoutMs?: number;
  cacheHints?: { stablePrefixChars?: number };  // prompt caching where supported
  meta: { storyId?: string; stage: string };    // for logs/accounting only
}

interface ModelRunner {
  info: RunnerInfo;
  status(): Promise<RunnerStatus>;
  listModels(): Promise<ModelInfo[]>;
  generateObject<T>(req: GenerateBase & { schema: ZodType<T>; schemaName: string }):
    Promise<{ value: T; usage: Usage }>;
  generateText(req: GenerateBase): Promise<{ text: string; usage: Usage }>;
  streamText(req: GenerateBase): AsyncIterable<{ delta: string } | { done: true; usage: Usage }>;
}

interface Usage { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number;
                  costUsd?: number; costKind: 'metered' | 'subscription-estimate' | 'free';
                  durationMs: number; }
```

### Profiles & routing

```jsonc
// settings.json (non-secret)
{
  "activeProfile": "claude-plan",
  "profiles": {
    "claude-plan":  { "default": { "runner": "claude-code-cli", "model": "opus" },
                      "roles":   { "light": { "runner": "claude-code-cli", "model": "haiku" } } },
    "api-mixed":    { "default": { "runner": "anthropic-api", "model": "claude-sonnet-5-5" },
                      "roles":   { "analysis": { "runner": "anthropic-api", "model": "claude-opus-5-5" },
                                   "writing":  { "runner": "openai-api",    "model": "<gpt model>" } } },
    "private":      { "default": { "runner": "ollama", "model": "qwen3-coder:30b" } }
  }
}
```

MVP UI: choose **one profile** (runner + model). Per-role overrides exist in
the settings file and an "Advanced" panel. This meets "don't over-engineer"
while keeping mixed-model setups possible.

## Important design decisions

- **D6.1** Runners are generic. No story-specific prompts or types live in
  `packages/models`.
- **D6.2** **Structured output is always validated by us**, whatever the
  native support. Flow: native schema mode, where available → parse →
  Zod-validate → on failure, **one targeted repair call** with the
  violations → fail with `MODEL_OUTPUT_INVALID`. Semantic validation
  against the inventory, such as "ID does not exist", is added by Epic 07
  through the same repair hook.
- **D6.3** Schemas sent to providers are the **portable subset** from
  Epic 03. Each runner may transform them further, e.g. strip unsupported
  keywords or inline `$ref`s.
- **D6.4** **CLI runners never touch credentials.** They spawn the
  user's installed, unmodified binary, which uses its own login. We never
  read token files or keychains, and never accept pasted subscription
  tokens such as `CLAUDE_CODE_OAUTH_TOKEN`. (Required by Anthropic's legal
  page; good hygiene for every vendor.)
- **D6.5** **CLI runners run locked down**, in an empty temporary working
  directory, **never** inside the analysed repository. A repository's
  `.claude/settings.json` hooks or `.mcp.json` would otherwise execute (see
  research). All tools are disabled: the model gets context only through
  the prompt. The prompt goes over stdin, never argv (argv length limits,
  and it would expose code in process listings).
- **D6.6** Concurrency is per runner (default: API 4, CLI 2, local 1) and
  enforced by the router. Stages that fan out (batched classification)
  respect it.
- **D6.7** Every result carries `Usage`. For subscription runners, cost is
  an *estimate* labelled as such (Claude Code reports `total_cost_usd` as a
  client-side estimate).
- **D6.8** Use the **Vercel AI SDK v7** for API providers, behind our own
  interface. It gives one client for Anthropic, OpenAI, Google, OpenRouter
  and OpenAI-compatible endpoints, with structured output via
  `Output.object`. If it gets in the way, swap it per provider later
  without touching callers.
- **D6.9** Do **not** use the community `ai-sdk-provider-claude-code`
  package. It routes through the Agent SDK, which Anthropic says
  third-party products must use with API keys. Spawning `claude -p`
  directly is the documented "end user's own binary" shape.

## Runner specifications

### ApiRunner (Anthropic / OpenAI / Google / OpenRouter)
- Keys come from the secrets store (Epic 13). Each provider is listed only
  if its key is present.
- Structured output: native strict JSON schema where supported.
- Prompt caching: Anthropic `cache_control` on the stable prefix (system +
  context pack), and OpenAI/Gemini automatic caching where applicable.
  This matters for Q&A, which reuses the story context.
- Model list: static curated defaults per provider (frontier / balanced /
  fast), plus an optional live `models` endpoint listing.
- Gemini: a free-tier key triggers an egress warning that free-tier data may
  be used for product improvement and human review.

### OpenAICompatibleRunner (Ollama, LM Studio, llama.cpp, custom URL)
- Base URL default `http://127.0.0.1:11434/v1` (Ollama). Detect running
  servers on known ports.
- Structured output: `response_format: {type: 'json_schema'}`. Also embed
  the schema in the prompt (recommended by Ollama docs).
- Context-length awareness: query or configure `num_ctx`. Warn when the
  context pack exceeds it.
- A non-localhost base URL flips `egress.leavesMachine = true`.

### ClaudeCodeCliRunner (pending Q3) — uses the user's Claude plan
- Detect: `claude --version`; `claude auth status` (JSON `authMethod`:
  `claude.ai` | `api_key` | …). Show which billing applies.
- Invocation (verify each flag against the installed version at runtime):
  ```
  cwd = <fresh empty temp dir>
  claude -p
    --output-format json
    --json-schema '<portable schema>'        # result in .structured_output
    --model <alias or id>
    --system-prompt-file <tmp file>          # our stage system prompt
    --tools ""                               # no built-in tools
    --disallowedTools "mcp__*"               # no MCP tools
    --strict-mcp-config                      # ignore user/project MCP config
    --safe-mode                              # no CLAUDE.md/hooks/plugins; auth still works
    --no-session-persistence
  stdin  = user prompt (context pack + instructions), ≤ 10 MB
  ```
- Parse `structured_output`, `usage`, `total_cost_usd` and
  `is_error`/`subtype`. Map auth, rate-limit and overload errors to typed
  errors.
- **Do not** pass `--bare`: bare mode ignores subscription login. Detect a
  future change where bare becomes the `-p` default (an auth failure while
  `auth status` says logged in), and show a clear message.
- Streaming for Q&A: `--output-format stream-json --verbose
  --include-partial-messages`, reading `text_delta` events.
- Show a one-time notice explaining that it uses the user's plan limits, is
  for personal use only, and that Anthropic's policy on scripted use has
  changed several times in 2026, with links.

### CodexRunner (pending Q3) — uses the user's ChatGPT plan or OpenAI key
- Prefer the official `@openai/codex-sdk`. It spawns the user's `codex` CLI
  and supports `outputSchema` per turn. Fall back to
  `codex exec --output-schema <file> --json --ephemeral` with the
  `--skip-git-repo-check` equivalent, in a temp dir, with a read-only
  sandbox and no network tools.
- Detect login status (`codex login status` or the SDK equivalent; verify).

### CopilotSdkRunner (pending Q3) — uses the user's Copilot plan
- `@github/copilot-sdk`, authenticated via the logged-in Copilot CLI user.
  `listModels()` for the picker.
- **Deny-all permission handler** (tools are on by default).
  `responseSchema` (preview), with our validation on top.

### BridgeRunner (mode J, pending Q3) — "Run inside Claude Code"
- `generate*()` enqueues a `Task {id, stage, instructions, contextPack,
  jsonSchema}` and awaits its resolution.
- An MCP server (stdio) exposes `begin_story`, `next_task`,
  `submit_result` and `story_status`, with validation errors returned as
  tool errors so Claude repairs in-session.
- A plugin (skill + MCP config) is distributed so the user runs `/himyc
  <url>` inside Claude Code. The skill instructs the loop.
- Q&A strategy per research doc options (decide when building).

## Dependencies

- Upstream: Epic 02 (package layout, errors), Epic 03 (portable JSON Schema
  export), Epic 13 (secrets, egress copy, consent hooks), decision Q3.
- Downstream: Epic 07 (pipeline), Epic 12 (Q&A), Epic 15 (settings and
  onboarding UI).

## Risks / open questions

- **Policy volatility (Claude Code runner).** Mitigation: an isolated
  runner, a feature flag, a visible caveat, and a TODO to re-verify the docs
  before release. Never build core value that *depends* on it.
- **CLI version drift.** Flags change. Probe capabilities at startup
  (`--help` parsing or `system/init` `capabilities`), pin a minimum version,
  and degrade with clear errors.
- **CLI latency.** Process start plus agent harness overhead per call.
  Mitigation: fewer, larger stage calls on CLI runners (the "stage merging"
  plan in Epic 07), and limited parallelism.
- **Schema dialect differences.** Contract tests per runner, run against
  every stage schema.
- **Local model quality.** Valid JSON isn't a good story. Epic 14 evals
  must report local-model quality honestly. Recommend minimum model sizes.
- **Rate limits on subscription plans.** One story is about 6–10 model
  calls. Surface plan-limit errors clearly, and offer resume from the
  cached stage.

## TODO

### Core
- [ ] `packages/models`: interfaces above, typed errors (`PROVIDER_*`,
      `MODEL_*`), and `Usage` aggregation helpers
- [ ] Structured-output engine: native → parse → Zod validate → one repair
      round (with violation list) → error. Tested with fake runners
- [ ] JSON extraction fallback for `prompt-and-validate` runners (fenced
      blocks, first balanced object, trailing-comma tolerance) with tests
- [ ] Schema transformer per runner (portable subset → provider dialect).
      Snapshot tests per provider
- [ ] `ModelRouter`: profile resolution, role defaults, per-runner
      concurrency semaphores, global cancellation
- [ ] Retry policy: exponential backoff on 429/5xx/overload, honoring
      `retry-after`. No retry on auth or validation errors
- [ ] Timeouts per call (default: 180 s structured, 60 s Q&A first token)
- [ ] Accounting: per-stage usage records returned to the pipeline, for
      `ChangeStory.provenance`

### Runners (implement those selected in Q3, in this order)
- [ ] `ApiRunner` via AI SDK v7
  - [ ] Anthropic (structured outputs, prompt caching, streaming)
  - [ ] OpenAI (Responses API, strict JSON schema, streaming)
  - [ ] Google Gemini (response schema, free-tier detection/warning)
  - [ ] OpenRouter (optional; `require_parameters` for structured output;
        `data_collection: deny` default)
  - [ ] Curated model defaults per provider (frontier / balanced / fast)
- [ ] `OpenAICompatibleRunner` (Ollama default, LM Studio, llama.cpp,
      custom URL), with detection on default ports, `num_ctx` handling,
      and a localhost-vs-remote egress flag
- [ ] `ClaudeCodeCliRunner` (if Q3 includes F)
  - [ ] **Re-verify** Anthropic's legal, headless and support pages, and
        record the date in `research/ai-execution.md`
  - [ ] Detection: version, `auth status` JSON, minimum version
  - [ ] Spawn wrapper: temp cwd, flag set above, stdin prompt, abort →
        SIGINT then SIGTERM, stdout JSON parse, stderr capture
  - [ ] Capability probe for `--json-schema`, `--safe-mode` and
        `--tools ""`, with a fallback path (prompt-and-validate) if
        `--json-schema` is missing
  - [ ] Streaming text for Q&A via `stream-json`
  - [ ] Error mapping (auth, rate limit/plan limit, overloaded, invalid
        schema, budget)
  - [ ] One-time caveat notice copy (with Epic 13)
  - [ ] Spike: confirm that a locked-down `-p` call with
        `--system-prompt-file` bills to the plan (not "extra usage") on a
        Pro account. Document the result
- [ ] `CodexRunner` (if Q3 includes G): Codex SDK, `outputSchema`, temp dir,
      read-only sandbox, login detection
- [ ] `CopilotSdkRunner` (if Q3 includes H): SDK client, deny-all
      permissions, `listModels`, `responseSchema`
- [ ] `BridgeRunner` + MCP server + Claude Code plugin (if Q3 includes J)
  - [ ] Task queue with long-poll `next_task`
  - [ ] `submit_result` validation → tool error with violations
  - [ ] Plugin manifest, skill instructions, `.mcp.json`
  - [ ] Browser UI auto-open from `begin_story`

### Detection & settings plumbing
- [ ] `GET /api/providers`: info + status + models for each registered
      runner
- [ ] `himyc doctor` output per runner
- [ ] Settings schema for profiles and roles, with validation and defaults
      (Epic 02 store)

### Tests
- [ ] Fake runner (deterministic scripted outputs) for the pipeline and UI
      tests
- [ ] Contract test suite run against every runner: simple object, every
      Epic 03 stage IR schema, a long input near context, cancellation,
      malformed-output repair
- [ ] Recorded fixtures (cassettes) for API runners. Live tests are opt-in
      via env keys
- [ ] CLI runner tests with a **fake `claude` / `codex` binary** on PATH
      that emits recorded JSON

## Definition of done

- The pipeline can run every stage through any configured runner without
  code changes.
- Each selected runner passes the contract suite (live, opt-in) and the
  recorded suite (CI).
- Settings show each runner's mechanism, billing, data recipient and
  caveats, all accurate.
