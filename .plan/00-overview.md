# How I Met Your Change — Plan Overview

> **What:** an interactive way to understand a Git commit or PR as a
> *story*: problem → solution → the important implementation concepts →
> how it fits together → everything else that changed. It's a
> change-understanding product, **not** an AI code reviewer.
>
> **State of the repo (2026-10-03):** empty. No code, no tooling. This plan
> is greenfield.
>
> **Status of the plan:** decisions Q1–Q8 **made** (2026-10-03, see
> [`decisions.md`](./decisions.md)). One minor item is still open: Q3.1,
> whether an Anthropic API key is available for development and evals.
>
> **MVP in one paragraph:** a personal, local-first tool (`npx himyc
> <url-or-path>`) that turns a GitHub PR or commit, public or private via
> "Connect GitHub", or a local repo commit or range, into a scrollytelling
> story in the browser. It's powered by Anthropic models through the
> owner's own Claude Code (Claude plan) or an Anthropic API key. It
> explores the repository read-only for context, answers questions in
> place, keeps a local library, and exports any story as a single
> self-contained HTML file.

## Implementation status (2026-10-03)

| Area | State |
|---|---|
| 02 Foundation | Workspace, TS 7, Biome, Vitest, dependency rules, CI (3 OSes + Playwright e2e), AGENTS.md, minimal store, CLI (`himyc <input>` opens the reader, `open`, `doctor`, `ls`), engine server (Hono, jobs, SSE, consent, static reader), web shell ✅ — device flow, export, settings, rerun routes pending |
| 03 Schema | Schemas, ids, RichText, ref resolution, validators, portable JSON Schema, 2 hand-written reference stories + a partial variant ✅ — refactor story and pathological fixtures pending |
| 04 Sources | Input parsing, local git, GitHub (API + cached blobless clone), device-flow client ✅ — `himyc login` + keychain storage pending |
| 05 Inventory | Diff parser, signals, units (hunk-level), packer ✅ — tree-sitter units and deterministic retrieval (layer B) pending |
| 06 Models | Runtime, router, validate/repair, ToolExecutor, MCP tool server, Claude Code runner ✅ — **live spike on the owner's machine pending**; API runner pending; effort, activity/partial streaming, silence watchdog, per-call diagnostics logs |
| 07 Pipeline | Compact plan, all stages, prompts v1, checks, assembly, cache, events ✅ — evals (Epic 14) needed to tune |
| 08 Design language | Tokens, fonts, primitives, `/specimen`, **15 themes** with their own palettes and fonts, AA-checked ✅ — icon set, review checklist pending |
| 09 Story experience | **Horizontal stepper** (owner direction 2026-10-04): steps per chapter, git-diff blocks before/after with ordered numbered tooltips, notes list, pager, keyboard; live progress with per-step bars; consent in the browser; New story page with repository browser and model/effort choice ✅ — progressive chapters, read-state persistence pending |
| 10 Diagrams | ELK layout + own SVG renderer, before → after morph, text alternatives ✅ — sequence/timeline, worker, hover notes pending |
| 11 Code & diff | Split diff blocks in the story (wrapping, notes, emphasis), Diff mode (tier tree, filters, concept labels, `#ref=` highlight) ✅ — context expansion, virtualization pending |
| 13 Security | Consent + egress preview, runner isolation, local server hardening (loopback, token, Host/Origin, CSP) ✅ — keychain secrets, fuzzing, redaction utility pending |
| 14 Quality | Unit/integration tests (167), Playwright e2e + axe for every theme (42 tests, incl. the real engine with a fake `claude`) ✅ — evals and visual snapshots pending |
| 12 Questions | Ask per step or per note, model + effort per question, streamed answers kept with the story, RepoTools ✅ — structured answers with refs/evidence pending |
| 15, 16 | Not started |

Try it (Claude Code installed and logged in): `pnpm install && pnpm build:web && pnpm himyc doctor && pnpm himyc <PR URL | path | rev>` — the story opens in your browser.
Read the reference stories: `pnpm dev:web`, then open `/fixture/retry-idempotency`. E2E: `pnpm e2e` (set `CHROMIUM` to use a preinstalled browser).

## Reading order

1. [`01-product-definition.md`](./01-product-definition.md): what and why,
   the 7 success questions, significance and evidence models
2. [`decisions.md`](./decisions.md): decisions, assumptions and the log
3. [`research/ai-execution.md`](./research/ai-execution.md): what is
   technically and contractually possible for running models (Claude
   subscription vs. API vs. CLI vs. local)
4. [`02-architecture.md`](./02-architecture.md): topology, packages, API,
   storage
5. [`03-change-story-model.md`](./03-change-story-model.md): **the central
   contract**
6. Then the epic you're implementing.

## Epic index

| # | Epic | Kind | Depends on | Decisions applied |
|---|---|---|---|---|
| 01 | [Product definition](./01-product-definition.md) | product | — | Q1, Q2, Q4, Q7, Q8 |
| 02 | [Architecture & foundation](./02-architecture.md) | engine/infra | 01 | Q2, Q7 |
| 03 | [Change Story model (schemas, fixtures)](./03-change-story-model.md) | contract | 01, 02 | — |
| 04 | [Source ingestion (GitHub & git)](./04-source-ingestion.md) | engine | 02, 03, (13) | Q4, Q5 |
| 05 | [Change inventory & deterministic analysis](./05-change-inventory.md) | engine | 03, (04) | — |
| 06 | [Model runtime (ModelRunner & providers)](./06-model-runtime.md) | engine | 02, 03, (13) | Q3, Q8 |
| 07 | [Analysis pipeline](./07-analysis-pipeline.md) | engine/AI | 03, 05, 06, 01 | Q8 |
| 08 | [Design language & identity](./08-design-language.md) | design/UI | 01 | — |
| 09 | [Story experience (walkthrough UI)](./09-story-experience.md) | UI | 02, 03, 08 | Q6, Q7 |
| 10 | [Diagrams](./10-diagrams.md) | UI | 03, 08 | — |
| 11 | [Code stage & diff explorer](./11-code-and-diff.md) | UI | 02, 03, 08 | — |
| 12 | [Contextual questions](./12-contextual-questions.md) | engine + UI | 05, 06, 07, 09 | Q8 |
| 13 | [Security & privacy](./13-security-and-privacy.md) | cross-cutting | 02 | Q2, Q3, Q5, Q7, Q8 |
| 14 | [Quality: testing & story evaluation](./14-quality-and-evaluation.md) | cross-cutting | 01, 03, (07) | — |
| 15 | [Polish, onboarding & release](./15-polish-and-release.md) | product/UI | all | Q1, Q2, Q3, Q5, Q7 |
| 16 | [Library, export & sharing](./16-export-and-sharing.md) | engine + UI | 02, 03, 09, 10, 11, (12) | Q7 |

## Dependency graph

```mermaid
graph LR
  E01[01 Product] --> E02[02 Architecture]
  E01 --> E08[08 Design language]
  E02 --> E03[03 Story model + fixtures]
  E02 --> E13[13 Security & privacy]
  E03 --> E04[04 Sources]
  E03 --> E05[05 Inventory]
  E03 --> E06[06 Model runtime]
  E04 --> E05
  E13 -.-> E04
  E13 -.-> E06
  E05 --> E07[07 Pipeline]
  E06 --> E07
  E03 --> E09[09 Story UI]
  E08 --> E09
  E03 --> E10[10 Diagrams]
  E08 --> E10
  E03 --> E11[11 Code & diff]
  E08 --> E11
  E10 --> E09
  E11 --> E09
  E07 --> E12[12 Questions]
  E09 --> E12
  E03 --> E14[14 Quality & eval]
  E07 --> E14
  E09 --> E16[16 Library & export]
  E10 --> E16
  E11 --> E16
  E16 --> E15
  E12 --> E15[15 Polish & release]
  E14 --> E15
```

Plain-text version:

```
01 ─┬─▶ 02 ─┬─▶ 03 ─┬─▶ 04 ─▶ 05 ─┐
    │       │       ├─▶ 05 ───────┼─▶ 07 ─┬─▶ 12 ─┐
    │       │       ├─▶ 06 ───────┘       │       │
    │       │       ├─▶ 09 ◀── 10, 11 ──▶ 16 (export) ──▶ 15
    │       │       ├─▶ 10                │       │
    │       │       ├─▶ 11                ├─▶ 14 ─┘
    │       │       └─▶ 14 (corpus early) │
    │       └─▶ 13 (cross-cutting: 04, 06, 09, 12)
    └─▶ 08 ─▶ 09, 10, 11
```

## Parallel work waves

The key enabler is **fixture-first development**: Epic 03 ships hand-written
`ChangeStory` fixtures, so the whole UI track can be built and polished
before the AI pipeline produces a single story.

| Wave | Engine track | UI track | Cross-cutting |
|---|---|---|---|
| **0** | ✅ Q1–Q8 resolved · 02 scaffolding · 06 Claude Code spike | 08 type/color/motion exploration | 14 corpus selection begins |
| **1** | 03 schemas + validators · 06 core + first runner · 04 | 03 fixtures (hand-written stories) · 08 primitives + `/specimen` | 13 server hardening, secrets |
| **2** | 05 inventory + context packer · 06 remaining runners | 09 story UI · 10 diagrams · 11 code stage & diff (all on fixtures) | 14 test infra |
| **3** | 07 pipeline (granular plan first) | 09 progressive rendering against live SSE | 13 egress consent · 14 eval harness |
| **4** | 12 questions (backend) · 07 prompt iteration from evals | 12 questions UI · 16 library + export | 14 baselines, B vs. B+C investigation experiment |
| **5** | Perf/size strategies | 15 polish, onboarding, settings | Release checklist |

## Milestones

| Milestone | Proof |
|---|---|
| **M0 Foundation** | Repo scaffolded, CI green, schemas + 3 fixtures validate, `/specimen` renders |
| **M1 "The fixture reads beautifully"** | A hand-written story renders end to end (all chapters, scenes, diagrams, diff links, Other Changes), keyboard-navigable, light and dark. No AI involved yet. |
| **M2 "First real story"** | `himyc <public PR URL>` produces a valid story end to end with one runner |
| **M3 "Connected"** | Questions answered in context; Story ⇄ Diff fully linked; progressive rendering; consent flow; GitHub device flow; investigation stage |
| **M3.5 "Shareable"** | Library; exported HTML opens offline and reads like the live app |
| **M4 "Measured"** | Eval baseline on the corpus; prompts iterated; runner defaults chosen from data |
| **M5 MVP release** | Polish, onboarding, docs, release checklist passed |

## Architectural spine (summary)

- **Local-first engine + browser UI** (Q2). The UI is a pure renderer
  of `ChangeStory` JSON.
- A **staged AI pipeline over typed intermediate representations**:
  inventory → classification → context brief → concept graph → problem →
  solution → teaching order → per-concept presentation → synthesis →
  deterministic assembly + validation. Logical stages can merge into fewer
  model calls per runner, and different stages can use different models.
- **Models select IDs and never invent coordinates.** Every code reference
  is validated against the deterministic inventory.
- **Coverage is total.** Every changed line is in a concept or in Other
  Changes, and nothing is hidden.
- **Evidence levels on claims** (observed / inferred / uncertain). No
  invented user problems.
- **The `ModelRunner` abstraction** hides API keys vs. the user's own
  subscription CLI. MVP: Claude Code CLI (plan) and Anthropic API. Other
  vendors and local models plug in later. Product code asks for roles, not
  vendors.
- **Context beyond the diff:** deterministic retrieval, plus a bounded,
  read-only investigation stage through our own git-backed tools (served
  in-process to the API runner, or as a local MCP server to Claude Code).
- **Stories outlive the session:** a local library, and export to a single
  offline HTML file.
- **Explicit egress:** the user sees and approves what code goes to which
  provider.

## Conventions for implementing agents

1. **Pick one epic** (or a clearly bounded TODO group within one). Read
   `00-overview.md`, `01`, `03` and your epic, plus any epic named in
   your Dependencies section.
2. **Check `decisions.md`** for any 🟡 OPEN decision your work depends on. If
   one is still open, implement the recommended option *behind an
   interface*, or stop and ask. Don't silently pick.
3. **Tick checkboxes** in your epic file as you complete items, in the same
   commit as the work. Add new TODOs you discover, rather than doing
   unplanned work silently.
4. **Contracts are sacred.** Changing `packages/schema` means bumping
   `schemaVersion` (if breaking), updating the fixtures, and noting it in
   the decision log.
5. **Respect package boundaries** (Epic 02 dependency rules). The UI never
   imports engine packages. Runners never contain product prompts.
6. **Design guardrails:** UI work must pass the Epic 08 anti-pattern list
   and design-review checklist.
7. **Tests travel with code.** Each epic's TODOs include its tests. CI must
   stay green.
8. **Record decisions.** Any non-trivial technical choice not covered here
   goes into `decisions.md` (decision log) with a date and one line of
   rationale.
