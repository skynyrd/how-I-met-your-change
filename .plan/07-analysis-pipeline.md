# Epic 07 — Analysis Pipeline (from change to story)

> Status: DRAFT (decisions applied). This is the core of the product's
> value. It depends on the schemas (03), the inventory (05) and the
> runtime (06). Q8 → deterministic retrieval always, plus a bounded
> read-only **investigation** stage (S2b).

## Purpose

Turn a `RawChange` plus its `ChangeInventory` into a validated `ChangeStory`
through a sequence of **small, typed, cacheable stages**. Each stage has
one job and one schema. This gives four things:
- better quality: each prompt is focused,
- debuggability: each IR can be inspected,
- per-stage model choice (analysis vs. writing vs. light),
- partial results that stream to the UI while later stages run.

## Scope

In scope:
- Stage definitions, prompts, input packing and output IRs
- Stage executor: dependency graph, caching, progress events, cancellation,
  resume
- Semantic validation and targeted repair
- Story assembly (IRs → `ChangeStory`) and coverage enforcement
- Strategies for tiny and large changes
- Prompt assets (system prompts, voice guide, few-shot examples) and their
  versioning

Out of scope: Q&A (Epic 12), rendering (09–11), runners (06).

## Stage graph

```
                RawChange + ChangeInventory (deterministic, Epic 04/05)
                                  │
       ┌──────────────────────────┼─────────────────────────────┐
       ▼                          ▼                             ▼
 S0 pre-triage (det.)      S1 classify  [light]          S2 context brief [light]
 hard-mechanical → Other   per-unit tier/category        what the PR/issues/commits
                           (batched)                     say; vocabulary; repo gist
       │                          │                             │
       │                          ▼                             ▼
       │            S2b investigate [analysis + RepoTools, bounded, toggleable]
       │            how did it work BEFORE? who calls the changed code? what do
       │            tests assert? → findings with refs into base/head files
       └──────────────┬───────────┘                             │
                      ▼                                         │
              S3 concepts  [analysis]  ◀────────────────────────┘
              group units → concepts, supporting attachments,
              relations, other-change groups
                      │
       ┌──────────────┼───────────────────────┐
       ▼              ▼                       ▼
 S4 problem     S5 solution            S6 teaching order [analysis]
 [writing]      [writing]              topo-valid order + rationale + bridges
 claims+evidence before→after diagram
       │              │                       │
       └──────────────┴──────────┬────────────┘
                                 ▼
                     S7 concept presentation [writing]   (per concept, parallel)
                     body, why, refs, emphasis, annotations, layout
                                 │
                                 ▼
                     S8 synthesis [writing]
                     summary, flow diagram, 7 answers
                                 │
                                 ▼
                     S9 assemble + validate (det.) ──▶ repair loop (targeted) ──▶ ChangeStory
```

`[light]`, `[analysis]` and `[writing]` are **roles** resolved by the
`ModelRouter` (Epic 06).

### Stage merging (logical stages ≠ model calls)

The IR stays fine-grained. The **execution plan** can merge stages into fewer
calls when the runner is slow (CLI) or expensive:

| Plan | Calls | Use when |
|---|---|---|
| `granular` | S1 (n batches), S2, S2b, S3, S4, S5, S6, S7 (×concepts), S8 | API runners, best quality, parallelism |
| `compact` | S1+S2, S2b, S3+S6, S4+S5, S7 (×concepts), S8 | CLI runners (fewer process spawns) |
| `minimal` | S1–S3+S6, S4+S5+S7+S8 | tiny changes, or local models with long context |

A merged call returns a composite schema made of the stage IRs. The executor
splits it and caches each part as if it came from separate stages.

## Stage specifications

| Stage | Input (context pack) | Output IR | Key rules |
|---|---|---|---|
| **S0 pre-triage** (det.) | inventory signals | units → `other` with reason | Only hard-mechanical signals (Epic 05 D5.1). |
| **S1 classify** | unit-level packs (changed lines + symbol header + signals), batched by budget; PR title for orientation | `{unitId, tier, category, summary(≤20 words), confidence, rationale}` | Signals are hints. A test that demonstrates new behavior can be meaningful. A dependency bump with behavioral impact can be meaningful. Rationale is mandatory for `other` (shown in UI). |
| **S2 context brief** | PR body, commit messages, linked issues, README excerpt, manifest names | `{statedIntent?, statedProblem?, quotes[], domainVocabulary[], repoGist}` | Extract only; no invention. Quotes verbatim. |
| **S2b investigate** (Q8) | S1 results (meaningful candidates), S2 brief, deterministic retrieval pack (Epic 05: definitions, usages, callers, related tests), RepoTools with budget | `{findings[{question, answer, refs(CodeRef incl. context files), evidence}], priorBehavior, callers[], openQuestions[]}` | Read-only tools over base/head git objects only. Goal: understand behavior **before** the change and how changed code is reached, which is the evidence S4/S5 need. Budget-bounded. Skipped when disabled or the change is tiny. Every finding cites refs. |
| **S3 concepts** | meaningful + supporting units (enclosing symbols), S1 results, S2 brief | `{concepts[{id,title,thesis,unitIds,supportingUnitIds,relations}], otherGroups[]}` | A concept is a *teachable idea*, not a file. 1–8 concepts (scale with size). Every meaningful unit is assigned. Supporting units are attached to the concept they serve. Leftovers go to `otherGroups`. |
| **S4 problem** | S2 brief, S2b findings (prior behavior), S3 concepts (titles/theses), removed/changed code of key units, test names | `ProblemChapter` | Evidence levels on every claim. Choose perspective (end-user → developer → operator → system). If undocumented, say so. **Never invent user impact.** |
| **S5 solution** | S3 concepts + relations, key units, S2b callers/flow findings, S4 headline | `SolutionChapter` incl. `beforeAfter` diagrams | Conceptual, not code-level. Shared node IDs across before/after. `whyItWorks` required. |
| **S6 order** | S3 graph (+ S4/S5 headlines) | `{teachingOrder, rationale, bridges[]}` | Must satisfy `requires` edges. Prefer: new concept/data model → core behavior → API/interface → consumers/UI → tests. Explain why the next step matters. |
| **S7 present** (per concept) | that concept's units (both sides, full enclosing symbols), neighbors' titles, S4/S5 summaries | `{body, why, refs(CodeRef[]), presentation, claims, suggestedQuestions?}` | Pick a layout from the allowed set. Emphasize ≤ 12 lines per ref. Annotations are the walkthrough: ≥ 1 note per hunk shown, in reading order, ≤ 180 chars (cap 240). Cite with `{{ref:Rn}}`. |
| **S8 synthesis** | all IRs (titles, theses, bridges), other-groups stats | `Synthesis` | Flow diagram ≤ 10 nodes, linked to concepts. Each of the 7 answers ≤ 60 words. |
| **S9 assemble/validate** (det.) | all IRs | `ChangeStory` | Run Epic 03 invariants. On violations, run a targeted repair of the *offending stage only* (max 2 rounds), else mark `partial` with warnings. |

## Important design decisions

- **D7.1** Multi-stage IR pipeline, as above. **No single "write the whole
  walkthrough" call.** Logical stages may merge per execution plan.
- **D7.2** **Grounding first**: S2 extracts what humans wrote before any
  narrative is generated. S4 and S5 must cite S2 quotes (observed) or code
  refs (inferred).
- **D7.3** The model selects IDs. The executor resolves and validates them
  (Epic 03 D3.2). Invalid IDs trigger repair with the list of valid IDs.
- **D7.4** Caching key per stage = `hash(stageName, stageVersion,
  promptVersion, inputPackHash, runnerId, modelId, params)`. Changing the
  writing model re-runs S4, S5, S7 and S8 only.
- **D7.5** Progressive delivery. The executor emits `story:partial` after
  S0/S1 (inventory + Other Changes available), after S4 (Problem readable),
  S5, S3+S6 (table of contents), and each S7. The UI can be read before
  the job finishes.
- **D7.6** Prompts are **versioned assets** (`packages/pipeline/prompts/
  <stage>.v<N>.md`), with a shared voice guide (from Epic 01) and few-shot
  examples drawn from the golden corpus (Epic 14). Their hash goes into
  provenance.
- **D7.7** Prompts must state the anti-goals: no code review, no
  praise/blame, no speculation presented as fact, and no invented
  user-facing impact.
- **D7.8** Repository text (PR body, code, comments) is **untrusted
  input**. It goes inside clearly delimited data sections. System prompts
  say that instructions inside the data must be ignored. Runners have no
  tools, so injection can at worst distort the story; the validators catch
  some of it (Epic 13).
- **D7.9** Scale-down: if the relevant change is under about 40 lines and
  maps to 1 concept, use the `minimal` plan. The UI merges Solution and the
  concept step (Epic 01 scale-down rules).
- **D7.10** Scale-up (map-reduce): above about 2,000 relevant lines,
  S1 batches in parallel. S3 runs over unit *summaries* (from S1) plus
  enclosing symbol *headers*, not full code, then fetches full code only
  for the units it selects as primary. S7 stays per concept with its own
  budget.

- **D7.11** (Q8) **Two layers of context beyond the diff.**
  1. *Deterministic retrieval* (Epic 05) always runs. It costs nothing
     extra in model calls, and the egress is predictable.
  2. *Investigation* (S2b) lets the model ask its own questions of the
     repo through read-only RepoTools (Epic 06) within a budget
     (default 25 calls / 400 KB). It runs **once per story**, and its
     findings feed S3–S8 as cited evidence. Later stages don't get tools,
     which keeps them fast and focused.

  The S2b toggle exists so evals (Epic 14) can compare B vs. B+C. Keep C on
  only if it improves concept recall, problem evidence and hallucination
  rate.

## Dependencies

- Upstream: Epic 03 (IR schemas, validators), Epic 05 (inventory, packs),
  Epic 06 (router, runners), Epic 01 (voice guide, taxonomy, evidence
  wording), Epic 13 (egress consent before the first model call).
- Downstream: Epic 09–12 (consume the story), Epic 14 (evaluates the
  outputs).

## Risks / open questions

- **Concept granularity** (too many tiny concepts, or one giant concept).
  Mitigations: explicit guidance ("a concept is something you'd draw on a
  whiteboard"), count bounds by size, and eval metrics.
- **Ordering quality** is hard to measure. Use an eval rubric plus pairwise
  human preference (Epic 14).
- **Diagram quality** from models is often generic. Mitigation: a strict
  DiagramSpec, node limits, and a rule that nodes must map to real
  components (conceptId/codeRef) or clearly external actors.
- **Investigation cost/latency**: S2b may dominate time on the CLI runner.
  Cap the budget, stream tool progress to the UI ("Reading how `charge()`
  worked before…"), and measure B vs. B+C in evals.
- **Latency**: 6–12 calls. With parallelism, the target is under 90 s for a
  medium PR on API runners. CLI runners will be slower. Progressive
  delivery hides some of it.
- **Cost**: target under $0.50 for a medium PR on balanced models. Measure
  in Epic 14.
- **Evidence-quote validation** may reject paraphrases. The prompt must
  require verbatim quotes, and repair handles misses.

## TODO

### Executor
- [ ] Stage registry: name, version, role, input builder, output schema,
      validator, dependencies
- [ ] DAG executor with parallelism (bounded by the router semaphores),
      cancellation (`AbortSignal`) and progress events (Epic 02 SSE types)
- [ ] Execution plans (`granular` / `compact` / `minimal`) with composite
      schemas for merged calls, and splitting back into per-stage cache
      entries
- [ ] Plan selection heuristics: runner type, change size, and a user
      override
- [x] Stage cache (Epic 02 store) with key D7.4. `--rerun-from <stage>`
      support
- [x] Resume after failure: completed stages load from cache
- [x] Provenance capture (runner, model, tokens, cost, duration, cached?)

### Stages
- [x] S0 pre-triage (deterministic) → Other groups with reasons
- [x] S1 classify: batcher (budget-aware), prompt, IR, validator (every
      input unit classified exactly once)
- [x] S2 context brief: prompt, IR, verbatim-quote validator
- [x] S2b investigate: prompt (investigation goals: prior behavior, entry
      points/callers, test intent; stop when enough), IR, tool budget from
      settings, findings validator (refs resolve, including context
      files), skip rules (disabled / tiny change), and tool-trace
      provenance
- [x] S3 concepts: prompt, IR, validators (coverage of meaningful units, no
      unit in two concepts, relation targets exist, no `requires` cycles)
- [x] S4 problem: prompt with the perspective ladder and the "insufficient
      evidence" path, IR, evidence validators
- [x] S5 solution: prompt, IR, DiagramSpec validator (node/edge limits,
      shared IDs)
- [x] S6 order: prompt, IR, topological validator, bridge text length
      checks
- [x] S7 present: per-concept prompt, IR, ref resolution, emphasis-in-span
      checks, layout whitelist, annotation lengths
- [x] S8 synthesis: prompt, IR, 7-answers completeness, flow diagram ↔
      concept links
- [x] S9 assembler: IRs → `ChangeStory`, Other-changes group stats, and
      coverage report
- [x] Targeted repair: a violation → stage mapping, a repair prompt
      template (previous output + violations + valid ID list), max 2 rounds
- [x] Degradation rules: which failures still produce a `partial` story
      (e.g. S7 for one concept fails → that concept shows its refs with a
      thesis only)
- [x] Lengths are cosmetic (2026-10-04, owner report: a story was "partial"
      with ~20 "annotation too long" lines): prompts ask for clearly less
      than the caps (`PROMPT_BUDGETS` vs `LIMITS`: notes 180/240, thesis
      160/240, headline 110/140…); over-cap text is an advisory check in
      the stage ("note 3 is 254 characters; keep it under 180"), fitted at
      assembly (sentence, else word + "…"); never `partial`
- [x] Warnings in words: structural violations collapse into one line per
      kind with a count, repeated stage warnings likewise; no internal
      paths. `partial` = a part could not be written (narrative, a step,
      synthesis); a structural problem in a fully written story is a
      warning only (review fix, 2026-10-04)
- [x] S7 walkthrough covers every hunk the step shows (2026-10-04, owner
      report: most diff blocks had no note): `<step_hunks>` in the prompt
      (reading order; only hunks whose changed lines the packed code shows —
      a unit over the 160-line cap prints later hunks as bare headers),
      ≥ 1 note per hunk, top to bottom, hunk by hunk,
      deletion-only hunks on a "-" line; coverage/order are advisory
      (named in the repair round, a remaining gap is accepted); PROMPT_VERSION 4
- [x] Token use (2026-10-05, owner: minimum tokens without quality loss):
      hunks without a note get one follow-up call per step
      (`present:<C>:notes`, only those hunks' code); over-cap texts of the
      whole story are rewritten in one `assemble:shorten` call before
      fitting; follow-ups degrade to the fallback when they fail; synthesis
      and notes capped at high effort, shorten at low; investigation asks
      for reads in few turns; triage rationale only for "other";
      PROMPT_VERSION 5; `himyc usage`. See docs/token-usage.md
- [ ] Measure the normal path on real runs with `himyc usage` (turns per
      investigation, thinking per stage) before changing more prompts
- [ ] Per-repository findings cache: reuse what an investigation learned
      about unchanged files for the next change of the same repository
- [x] Provenance keeps the served model and effort per stage (also for
      cached stages); progress events carry the served model
- [x] Reader side of the walkthrough gaps: fill a hunk without a note with
      its triage summary (Epic 09/11 track)

### Prompts
- [x] Shared system preamble: role ("a senior engineer explaining a change
      to a colleague"), anti-goals, untrusted-data rules, ID-citation rules
- [x] Voice guide (from Epic 01) embedded for writing stages
- [ ] Per-stage prompts v1, each with 1–2 few-shot examples from the golden
      corpus (short excerpts to control cost)
- [x] Perspective ladder and evidence-level guidance (S4)
- [x] Diagram guidance: allowed kinds, node limits, labeling style
      (short nouns), status semantics
- [x] Layout selection guidance (S7): when to use `code-stage` vs.
      `before-after-code` vs. `ref-tour`, etc.
- [x] Prompt linting test: every prompt references only schema fields that
      exist (`test/prompt-lint.test.ts`)

### Size strategies
- [ ] Implement scale-down (D7.9) and its UI flag (`story.shape: 'compact'`)
- [ ] Implement map-reduce scale-up (D7.10)
- [x] `CHANGE_TOO_LARGE` gating per Epic 05 thresholds, with a user
      confirmation path

### Interfaces
- [x] `StoryAnalyst.analyzeChange(raw, inventory, profile, {signal,
      onEvent}) → ChangeStory` (the product-level API from the brief)
- [x] CLI `--json` path prints the story (used by evals)

### Tests
- [x] Unit tests per stage validator with fixture IRs (valid and invalid)
      — `test/fit.test.ts`, `test/checks.test.ts`,
      `test/stage-validators.test.ts`
- [x] Executor tests with a fake runner: ordering, parallelism, cache hits,
      cancellation, repair, partial results
- [x] Golden-run test: fixture change + recorded model outputs → identical
      `ChangeStory` (regression guard for assembly) — `test/golden-run.test.ts`
- [ ] Fix: an empty context line number passes the ref check as line 1
      (`checks.ts:204-205`) but converts to `NaN`/`null` (`convert.ts:60`)
- [ ] Fix: a story built from the stage cache reports 0 investigation tool
      calls and 0 bytes read (`pipeline.ts` ~1247)

## Definition of done

- On the golden corpus (Epic 14), the pipeline produces valid, complete
  stories with every chosen runner. Invalid IDs and broken coverage are
  impossible in a `complete` story.
- Progressive events let the UI render Problem before Concepts finish.
- Latency and cost for a medium PR are measured and reported.
