# Research — How can the app actually execute AI models?

> **Decision (Q3, 2026-10-03): MVP uses Anthropic only — the Claude Code
> CLI runner (mode F, the owner's Claude plan) and the Anthropic API runner
> (mode A).** Everything else below is reference material for later
> runners.
>
> Researched 2026-10-03. Policies in this area changed several times in 2026,
> so **re-verify before implementing** each runner (Epic 06 has a TODO for
> this).
> Legend: **[V]** = read on the official page or repo. **[R]** = reported by
> multiple secondary sources; not read on an official page.

## TL;DR

1. **A Claude subscription is not API access.** Pro/Max include Claude Code,
   but "doesn't include access to the Claude API or Console" [V]. The
   Anthropic API needs separate, pay-per-token Console billing.
2. **A local app may drive the user's own, unmodified, self-authenticated
   `claude` CLI.** Anthropic's legal page says its restrictions do not
   "prevent an end user from signing in to the unmodified Claude Code binary
   with their own Claude subscription" [V]. Anthropic's support docs say
   `claude -p` usage "still draw[s] from your subscription's usage limits"
   [V]. **But:** the policy has been unstable all year, the Consumer Terms
   prohibit "automated or non-human means … script" access except where
   "explicitly permit[ted]" [V], and the docs say `--bare`, which does
   **not** use subscription login, "will become the default for `-p`" [V].
   Treat this as **supported, opt-in, personal-use, with a visible caveat**,
   not as a foundation.
3. **What is explicitly forbidden:** an app offering "Claude.ai login",
   routing requests "through Free, Pro, or Max plan credentials on behalf of
   their users", or "collect[ing], stor[ing], or intermediat[ing] Claude.ai
   credentials or session tokens" [V]. So: no reading of Claude Code's OAuth
   tokens, no `setup-token` tokens pasted into our app, and no Agent SDK +
   subscription inside a distributed product.
4. **The cleanest way to use a Claude subscription is to run *inside* Claude
   Code.** Plugins, skills and MCP servers are official extension points [V].
   Limitation: Claude Code does **not** support MCP *sampling* [V via open
   feature request], and sampling was deprecated in the MCP spec
   (2026-07-28) [V]. So the Claude Code session must drive our tools; our
   server cannot call Claude Code's model.
5. **Other vendors' paths:**
   - **OpenAI** ships an official Codex SDK that wraps the user's
     `codex` CLI, works with "Sign in with ChatGPT", and has `--output-schema`
     [V]. It also launched OAuth "Sign in with ChatGPT" for third-party apps
     to spend Plus/Pro plan usage (2026-09-29). It is self-serve for open
     source and a limited trial for commercial apps [R, multiple sources].
   - **GitHub's Copilot SDK** is GA and uses the user's Copilot plan [R + V
     on README].
   - **Google:** Gemini CLI stopped serving individual-subscription requests
     on 2026-06-18 [R, multiple sources incl. Google Developers Blog]. Use
     the Gemini **API** instead.
6. **Local models** (Ollama, LM Studio, llama.cpp) support JSON-schema-
   constrained output and keep code on the machine. Narrative quality is the
   tradeoff.

## Detailed findings

### Anthropic / Claude

| Topic | Finding | Source |
|---|---|---|
| Subscription vs API | "A paid Claude subscription enhances your chat experience but doesn't include access to the Claude API or Console." The Pro plan "does not include API usage through the Claude Console." | [V] support.claude.com/en/articles/9876003, /8325606 |
| Shared limits | Claude and Claude Code usage count against the same plan limits. | [V] support.claude.com/en/articles/11145838 |
| `claude -p` on a plan | "For now, nothing has changed: Claude Agent SDK, `claude -p`, and third-party app usage still draw from your subscription's usage limits." A planned move to separate monthly credits (June 15, 2026) was **paused**. Article updated 2026-06-16. | [V] support.claude.com/en/articles/15036540 |
| Developers & OAuth | "Developers building products or services … including those using the Agent SDK, should use API key authentication … Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users. Moreover, developers may not collect, store, or intermediate Claude.ai credentials or session tokens." | [V] code.claude.com/docs/en/legal-and-compliance |
| End user's own binary | "Nor does it prevent an end user from signing in to the unmodified Claude Code binary with their own Claude subscription, including where a platform hosts Claude Code." Products that run Claude Code: "The Claude Code binary must not be modified … Each end user must authenticate with their own … Claude subscription plan credentials." | [V] same page |
| Usage expectation | "Advertised usage limits for Pro and Max plans assume ordinary, individual usage of Claude Code and the Agent SDK." | [V] same page |
| Consumer Terms | Prohibits "access[ing] the Services through automated or non-human means, whether through a bot, script, or otherwise", "Except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it". | [V] anthropic.com/legal/consumer-terms |
| Agent SDK note | "Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK." | [V] code.claude.com/docs/en/agent-sdk/overview |
| 2026 enforcement | Jan 2026: subscription OAuth tokens rejected from third-party harnesses. Apr 2026: third-party harnesses moved to "extra usage" billing. Some reports of the official CLI being misflagged as third-party (anthropics/claude-code#45134, closed "not planned"). | [R] |
| Headless structured output | `claude -p --output-format json --json-schema '<schema>'` puts the result in `structured_output`, along with `total_cost_usd` and `usage`. | [V] code.claude.com/docs/en/headless |
| Bare mode | "bare mode doesn't use your subscription login" … "`--bare` is the recommended mode for scripted and SDK calls, and will become the default for `-p` in a future release." | [V] same page |
| Repo config risk | "Without `--bare`, a `-p` session runs the hooks in a project's `.claude/settings.json` and connects the servers in its `.mcp.json`, even in a folder you've never trusted." → **never run `claude -p` with the analysed repo as cwd.** | [V] same page |
| Lock-down flags | `--tools ""` (disable built-ins), `--disallowedTools "mcp__*"`, `--strict-mcp-config`, `--safe-mode` (no CLAUDE.md/hooks/plugins/MCP, but "Authentication … work[s] normally"), `--no-session-persistence`, `--system-prompt-file`, `--model`, `--max-budget-usd`, `--max-turns`. `claude auth status` returns JSON with `authMethod`. Piped stdin is capped at 10 MB. | [V] code.claude.com/docs/en/cli-reference |
| MCP sampling | Not supported in Claude Code (feature request open since 2025-06). Sampling deprecated in MCP spec 2026-07-28 (SEP-2577). | [V] (request open), [V] spec |
| API | Structured outputs are GA (`output_config.format` json_schema). Models / prices (input/output per MTok): Fable 5.1 `claude-fable-5-1` $10/$50; Opus 5.5 `claude-opus-5-5` $4/$20; Sonnet 5.5 `claude-sonnet-5-5` $2/$10; Haiku 4.5 `claude-haiku-4-5-20251001` $1/$5. Batch: −50%. | [V] platform.claude.com docs |
| Data | API: no training on customer content; 30-day standard retention; ZDR by agreement. Consumer plans (incl. Claude Code on a Pro/Max account): user-controlled training setting. Retention is 5 years if training is allowed, else 30 days. | [V] Commercial Terms, anthropic.com/news/updates-to-our-consumer-terms |

### OpenAI

| Topic | Finding | Source |
|---|---|---|
| Subscription vs API | Separate billing; ChatGPT Plus/Pro ≠ API. | [R] help.openai.com/en/articles/8156019 |
| Codex CLI | "Sign in with ChatGPT … use Codex as part of your Plus, Pro, Business, Edu, or Enterprise plan." `codex exec` supports `--output-schema <file>`, `--json` (JSONL events), `--ephemeral`, `-o`. | [V] openai/codex README + `codex-rs/exec/src/cli.rs` |
| Codex SDK | `@openai/codex-sdk` (Apache-2.0) "wraps the `codex` CLI … spawns the CLI and exchanges JSONL events". Uses the CLI's stored login or an API key. Supports `outputSchema` per turn. | [V] npm/README |
| Sign in with ChatGPT | OAuth 2.0 + OIDC + PKCE. Plus/Pro users authorize apps to spend plan usage (weekly per-app cap). Open-source apps: self-serve. Commercial: limited trial. Calls the Responses API with the user's bearer token. Launched DevDay 2026-09-29. | [R] Simon Willison's DevDay live blog, others; openai.com interest form exists |
| API data | API data not used for training by default; abuse logs ≤ 30 days; ZDR by approval. Plan-usage routes (Codex login, SiwC) follow **consumer** data controls. | [R] |

### Google

| Topic | Finding | Source |
|---|---|---|
| Gemini CLI | Stopped serving free / AI Pro / Ultra individual accounts on **2026-06-18**; replaced by Antigravity CLI (`agy`). Still works with paid API keys. | [R] developers.googleblog.com (transition post) + several outlets |
| Antigravity CLI | Has `-p` and JSON output; **no schema flag**; collects interaction data by default (opt-out); reported non-TTY stdout bug. Terms for driving it from another app are unclear. | [R]/[V] README |
| Gemini API | Structured output via `responseJsonSchema`. **Free tier ("Unpaid Services") data may be used to improve Google products, and human reviewers may read inputs/outputs.** Paid tier is not. | [R] ai.google.dev/gemini-api/terms |
| Consumer plan | AI Pro/Ultra do not include Gemini API access (they include some Cloud credits). | [R] |

### GitHub

| Topic | Finding | Source |
|---|---|---|
| Copilot SDK | `@github/copilot-sdk`, GA 2026-06-02. Uses the logged-in Copilot CLI user or OAuth/GitHub App user tokens; each prompt counts against the user's Copilot allowance. `responseSchema` (preview, strict). **Tools are on by default**, so a deny-all permission handler is required. | [R] changelog, [V] README |
| GitHub Models | Fully retired 2026-07-30. | [R] github.blog changelog |

### Local models

| Runtime | Structured output | Notes |
|---|---|---|
| Ollama | `format: <json schema>` (native), `response_format` on `/v1/chat/completions` | Docs advise also putting the schema in the prompt. Its Anthropic-compatible endpoint lacks schema support. |
| LM Studio | `response_format` json_schema on OpenAI-compatible endpoint | |
| llama.cpp server | `json_schema` via grammar-constrained sampling | |

Laptop-class code models reported as strong: Qwen3-Coder 30B-A3B (~19 GB at
Q4), gpt-oss-20b (~14 GB), Devstral Small 24B. [R] Constrained decoding
guarantees *valid JSON*, not *good stories*; expect weaker ordering and
narrative.

### Aggregators & libraries

- **OpenRouter:** one key, many models. Can deny data collection and require
  ZDR endpoints per request. Structured-output support varies per endpoint.
  [R]
- **Vercel AI SDK v7** (`ai`): unified API across Anthropic, OpenAI, Google,
  OpenRouter and Ollama providers. Structured output via
  `generateText({ output: Output.object({ schema }) })`; `generateObject`
  is deprecated. [V npm] Community CLI providers exist
  (`ai-sdk-provider-claude-code`, which wraps the **Agent SDK**, and
  `ai-sdk-provider-codex-cli`). Gemini CLI's is archived. [V npm]
  - We should **not** use the Claude Code community provider. It goes
    through the Agent SDK, which is exactly what the docs say third-party
    products must use with API keys. Spawning the user's own installed
    `claude` binary ourselves is the documented, permitted shape.

## Execution modes — what is real

| # | Mode | Mechanism | User pays with | Code leaves machine? | Structured output | Contractual clarity | Effort |
|---|---|---|---|---|---|---|---|
| A | **Anthropic API** | API key | Pay-per-token (Console) | Yes → Anthropic (API terms) | Native, strict | ✅ High | Low |
| B | **OpenAI API** | API key | Pay-per-token | Yes → OpenAI (API terms) | Native, strict | ✅ High | Low |
| C | **Gemini API** | API key | Free tier or paid | Yes → Google (free tier: may be used for training/human review) | Native | ✅ High (warn on free tier) | Low |
| D | **OpenRouter** | API key / OAuth PKCE | Pay-per-token | Yes → routed provider | Varies per endpoint | ✅ Med-High | Low |
| E | **Local model** (Ollama / LM Studio / llama.cpp) | Local HTTP | Own hardware | **No** | Grammar-constrained | ✅ High | Low |
| F | **Claude Code CLI** (`claude -p`) | Spawn user's installed, self-authenticated binary | Claude Pro/Max plan | Yes → Anthropic (consumer data settings) | `--json-schema` | ⚠️ Medium: permitted shape, unstable policy, possible future `--bare` default | Medium |
| G | **Codex CLI / Codex SDK** | Spawn user's installed, self-authenticated `codex` | ChatGPT plan (or API key) | Yes → OpenAI (consumer data controls on plan) | `--output-schema` | ✅ High (official SDK) | Medium |
| H | **Copilot SDK** | User's Copilot CLI login | Copilot plan / credits | Yes → GitHub / model vendor | `responseSchema` (preview) | ✅ High (GA) | Medium |
| I | **Sign in with ChatGPT** (OAuth) | OAuth in our app | ChatGPT plan (per-app cap) | Yes → OpenAI | Native (Responses API) | ✅ for open source (self-serve), trial for commercial | Medium |
| J | **Inside Claude Code** (plugin + MCP server + skill) | User runs Claude Code; our MCP tools serve inputs and accept stage outputs; the browser UI renders | Claude Pro/Max plan | Yes → Anthropic (consumer data settings) | Our MCP tool validates submitted JSON; repair by tool error | ✅ High (normal Claude Code usage) | High (different UX/control flow) |
| ✗ | Agent SDK with subscription in a distributed app; reading Claude OAuth tokens; Gemini CLI on personal accounts; GitHub Models; MCP sampling | — | — | — | — | ❌ Not allowed or not available | — |

### How mode J would work (if chosen)

```
Claude Code session (user's subscription)
  │  /himyc https://github.com/org/repo/pull/482      ← skill shipped in our plugin
  ▼
our MCP server (local, stdio)                          ← same engine packages
  tools:  begin_story(input)        → storyId, inventory summary, UI URL
          next_task(storyId)        → {stage, instructions, contextPack, jsonSchema}
          submit_result(taskId, json)  → validated; errors returned for repair
          (loop until done)
  ▼
browser UI (opened by begin_story) renders progress + story, same as other modes
```

- Questions asked in the browser can't reach Claude Code (no sampling).
  Options: (1) ask questions inside Claude Code via a `/himyc-ask` skill and
  show the answers in the UI; (2) a `wait_for_question` long-poll tool keeps
  the session serving questions; (3) answer questions with another
  configured runner.
- Inside the engine this is just another `ModelRunner`: a **bridge runner**
  whose `generate()` enqueues a task and resolves when `submit_result`
  arrives. The pipeline stays unaware.

## Recommendation (for decision Q3)

- **MVP default:** an API-key runner over a unified client, covering Anthropic
  (A), OpenAI (B), Gemini (C) and optionally OpenRouter (D), plus **local
  models (E)** for privacy. These are low effort and contractually clean.
- **Use your Claude subscription:** add **F (Claude Code CLI runner)** as
  opt-in, local-only, personal-use, with a one-time notice that explains the
  caveats. Re-verify the policy at implementation time. If the docs
  tighten, F can be switched off without touching anything else.
  Optionally add **J** later as the "most clearly sanctioned" subscription
  path.
- **Also cheap and clean if you have those plans:** G (Codex) and
  H (Copilot SDK).
- **Phase 2:** I (Sign in with ChatGPT), and only if the app is open source
  or accepted into the trial.

## Sources

- https://support.claude.com/en/articles/9876003
- https://support.claude.com/en/articles/8325606-what-is-the-pro-plan
- https://support.claude.com/en/articles/11145838
- https://support.claude.com/en/articles/15036540
- https://code.claude.com/docs/en/legal-and-compliance
- https://code.claude.com/docs/en/headless
- https://code.claude.com/docs/en/cli-reference
- https://code.claude.com/docs/en/authentication
- https://code.claude.com/docs/en/agent-sdk/overview
- https://code.claude.com/docs/en/plugins · https://code.claude.com/docs/en/mcp
- https://www.anthropic.com/legal/consumer-terms
- https://www.anthropic.com/news/updates-to-our-consumer-terms
- https://platform.claude.com/docs/en/about-claude/models/overview
- https://github.com/anthropics/claude-code/issues/1785 (MCP sampling request)
- https://github.com/openai/codex (README, `codex-rs/exec/src/cli.rs`) · https://www.npmjs.com/package/@openai/codex-sdk
- https://simonwillison.net/2026/Sep/29/openai-devday-2026-live-blog/ · https://openai.com/form/sign-in-with-chatgpt-interest/
- https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- https://ai.google.dev/gemini-api/terms
- https://github.blog/changelog/2026-06-02-copilot-sdk-is-now-generally-available/
- https://github.blog/changelog/2026-07-01-github-models-is-being-fully-retired-on-july-30-2026/
- https://www.npmjs.com/package/ai (v7)
