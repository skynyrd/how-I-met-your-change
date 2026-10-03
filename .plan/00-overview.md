# How I Met Your Change — Plan Overview

> **What:** an interactive way to understand a Git commit or PR as a
> *story*: problem → solution → the important implementation concepts →
> how it fits together → everything else that changed. It's a
> change-understanding product, **not** an AI code reviewer.
>
> **State of the repo (2026-10-03):** empty. No code, no tooling. This plan
> is greenfield.
>
> **Status of the plan:** DRAFT. Eight product/architecture decisions are
> open in [`decisions.md`](./decisions.md) (Q1–Q8). Epics mark where they
> depend on them.

## Reading order

1. [`01-product-definition.md`](./01-product-definition.md): what and why,
   the 7 success questions, significance and evidence models
2. [`decisions.md`](./decisions.md): open questions and assumptions
3. [`research/ai-execution.md`](./research/ai-execution.md): what is
   technically and contractually possible for running models (Claude
   subscription vs. API vs. CLI vs. local)
4. [`02-architecture.md`](./02-architecture.md): topology, packages, API,
   storage
5. [`03-change-story-model.md`](./03-change-story-model.md): **the central
   contract**
6. Then the epic you're implementing.

## Epic index

| # | Epic | Kind | Depends on | Blocked by decision |
|---|---|---|---|---|
| 01 | [Product definition](./01-product-definition.md) | product | — | Q1, Q2, Q4, Q7 (scope) |
| 02 | [Architecture & foundation](./02-architecture.md) | engine/infra | 01 | **Q2** |
| 03 | [Change Story model (schemas, fixtures)](./03-change-story-model.md) | contract | 01, 02 | — |
| 04 | [Source ingestion (GitHub & git)](./04-source-ingestion.md) | engine | 02, 03, (13) | **Q4, Q5** |
| 05 | [Change inventory & deterministic analysis](./05-change-inventory.md) | engine | 03, (04) | — |
| 06 | [Model runtime (ModelRunner & providers)](./06-model-runtime.md) | engine | 02, 03, (13) | **Q3** |
| 07 | [Analysis pipeline](./07-analysis-pipeline.md) | engine/AI | 03, 05, 06, 01 | (Q8) |
| 08 | [Design language & identity](./08-design-language.md) | design/UI | 01 | — |
| 09 | [Story experience (walkthrough UI)](./09-story-experience.md) | UI | 02, 03, 08 | **Q6** |
| 10 | [Diagrams](./10-diagrams.md) | UI | 03, 08 | — |
| 11 | [Code stage & diff explorer](./11-code-and-diff.md) | UI | 02, 03, 08 | — |
| 12 | [Contextual questions](./12-contextual-questions.md) | engine + UI | 05, 06, 07, 09 | **Q8** |
| 13 | [Security & privacy](./13-security-and-privacy.md) | cross-cutting | 02 | Q2, Q3 |
| 14 | [Quality: testing & story evaluation](./14-quality-and-evaluation.md) | cross-cutting | 01, 03, (07) | — |
| 15 | [Polish, onboarding & release](./15-polish-and-release.md) | product/UI | all | Q1, Q2, Q5, Q7 |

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
  E12 --> E15[15 Polish & release]
  E14 --> E15
```

Plain-text version:

```
01 ─┬─▶ 02 ─┬─▶ 03 ─┬─▶ 04 ─▶ 05 ─┐
    │       │       ├─▶ 05 ───────┼─▶ 07 ─┬─▶ 12 ─┐
    │       │       ├─▶ 06 ───────┘       │       │
    │       │       ├─▶ 09 ◀── 10, 11     │       ├─▶ 15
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
| **0** | Resolve Q1–Q8 · 02 scaffolding | 08 type/color/motion exploration | 14 corpus selection begins |
| **1** | 03 schemas + validators · 06 core + first runner · 04 | 03 fixtures (hand-written stories) · 08 primitives + `/specimen` | 13 server hardening, secrets |
| **2** | 05 inventory + context packer · 06 remaining runners | 09 story UI · 10 diagrams · 11 code stage & diff (all on fixtures) | 14 test infra |
| **3** | 07 pipeline (granular plan first) | 09 progressive rendering against live SSE | 13 egress consent · 14 eval harness |
| **4** | 12 questions (backend) · 07 prompt iteration from evals | 12 questions UI | 14 baselines |
| **5** | Perf/size strategies | 15 polish, onboarding, settings | Release checklist |

## Milestones

| Milestone | Proof |
|---|---|
| **M0 Foundation** | Repo scaffolded, CI green, schemas + 3 fixtures validate, `/specimen` renders |
| **M1 "The fixture reads beautifully"** | A hand-written story renders end to end (all chapters, scenes, diagrams, diff links, Other Changes), keyboard-navigable, light and dark. No AI involved yet. |
| **M2 "First real story"** | `himyc <public PR URL>` produces a valid story end to end with one runner |
| **M3 "Connected"** | Questions answered in context; Story ⇄ Diff fully linked; progressive rendering; consent flow |
| **M4 "Measured"** | Eval baseline on the corpus; prompts iterated; runner defaults chosen from data |
| **M5 MVP release** | Polish, onboarding, docs, release checklist passed |

## Architectural spine (summary)

- **Local-first engine + browser UI** (pending Q2). The UI is a pure renderer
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
  subscription CLIs vs. local models vs. a Claude Code bridge. Product code
  asks for roles, not vendors.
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
