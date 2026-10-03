# Epic 14 — Quality: Testing & Story Evaluation

> Status: DRAFT (decisions applied). The golden corpus can start
> immediately. The eval harness needs Epic 07. Runners: Anthropic only
> (Q3). Evals may run on the owner's Claude plan (Q3.1 open), so they must
> be usage-frugal.

## Purpose

Two kinds of quality matter, and this epic owns the infrastructure for both:

1. **Engineering quality:** test infrastructure and conventions shared by
   all epics (each epic still writes its own tests).
2. **Story quality:** does a generated story actually let a developer answer
   the 7 success questions? Are the classification, ordering and evidence
   right? This is the product's core value, so it needs a real
   **evaluation harness**, not vibes.

## Scope

In scope:
- Test stack and conventions: unit, integration, contract, e2e, visual,
  accessibility, performance
- The **golden corpus**: real public changes with expectations
- The eval harness: automated checks, rubric scoring (LLM-judge and
  human), regression tracking, cost and latency tracking
- Model comparison reports (to inform defaults and the Q3 runner choice)
- Recorded model I/O fixtures for deterministic CI

Out of scope: tests that belong to a specific epic. Those epics own them,
using the infrastructure here.

## Golden corpus

~20 public, permissively licensed changes. Each entry:
`{source URL, base/head SHAs (pinned), shape tags, language, size,
expectations}`.

Coverage targets:

| Shape | Count | Examples of what it tests |
|---|---|---|
| Small bug fix with linked issue | 3 | Problem evidence (observed), scale-down |
| Small fix with **no** stated motivation | 2 | "Undocumented" path, no hallucinated user impact |
| Cross-layer feature (model → API → UI → tests) | 3 | Concept grouping, teaching order |
| Refactor / architecture change | 2 | Before/after diagrams, "no behavior change" framing |
| Mechanical-heavy (rename sweep, formatting, codemod) | 2 | Classification, repetitive-pattern clustering, Other Changes |
| Dependency bump with real behavioral impact | 1 | Promotion of a normally-mechanical change |
| Lockfile/generated-only | 1 | "Nothing meaningful" story |
| Performance / concurrency change | 1 | Inferred evidence quality |
| Security/auth behavior change | 1 | Significance + careful language |
| Large PR (2k–8k relevant lines) | 2 | Map-reduce path, latency, cost |
| Non-JS languages (Go, Python, Rust, Java mix) | spread across the above | Symbol extraction, highlighting |
| Prompt-injection attempt (synthetic repo) | 1 | Untrusted-data handling |

**Expectations** per entry, hand-written by a human who read the change:
- the problem in one sentence, and who was affected
- must-have concepts (e.g. "idempotency key generation", "key persisted
  with charge") and must-not-have concepts
- the units/files that **must** be meaningful, and those that **must** be
  "other"
- ordering constraints (e.g. "data model before API")
- known facts that must not be contradicted, and tempting hallucinations
  that must not appear
- for 3 entries: a full reference story (shared with Epic 01/03 fixtures)

## Metrics

| Metric | How |
|---|---|
| Schema validity / completeness | Automated: `validateStory` passes, status `complete` |
| Coverage | Automated: every unit assigned |
| Classification precision/recall (meaningful vs. other) | Automated vs. expectations |
| Concept recall (must-have concepts present) | LLM-judge match + human spot-check |
| Ordering constraint satisfaction | Automated vs. expectations |
| Evidence integrity | Automated: verbatim quotes valid; observed claims have sources |
| Hallucination rate | LLM-judge against known facts + human review of flagged items |
| 7-question answerability | Rubric: a *separate* judge model reads only the story and answers the 7 questions; compare to expectations |
| Readability / voice adherence | Rubric (judge + human), style lints (banned phrases, length bounds) |
| Latency (p50/p95) and cost per story | From provenance |
| Q&A groundedness | 30-question set: ref validity, scope labelling, judge score |

LLM-judge caveats: use a different model family from the generator where
possible, publish the judge prompts, and calibrate against human scores on
a subset. A metric moving on judge scores alone is a hypothesis, not a
result.

## Important design decisions

- **D14.1** Evals run from the CLI: `pnpm eval --corpus golden --profile
  <p> [--stages …]`. Reports are JSON + Markdown in `eval-reports/` (not
  committed by default; the summary is committed per release).
- **D14.2** CI runs **only deterministic tests** with recorded model
  outputs. Live evals are manual or nightly with keys, never blocking PRs.
- **D14.3** Each prompt change (Epic 07) needs a before/after eval summary
  on at least the 6-entry "smoke" subset.
- **D14.4** Visual regression for the specimen page and every scene/layout
  (fixture-driven), in both themes.
- **D14.6** **Plan-frugal evals.** Until an API key exists (Q3.1), evals
  run through the Claude Code runner on the owner's plan. So: a 6-entry
  smoke subset by default; stage-level caching (only re-run changed
  stages); recorded outputs for everything deterministic; full-corpus runs
  are deliberate, not automatic.
- **D14.7** **The Q8 experiment is first-class.** Every full eval run
  compares *retrieval only* (B) with *retrieval + investigation* (B+C) on
  concept recall, problem-evidence quality, hallucination rate, latency and
  usage. Investigation stays on by default only if it wins.
- **D14.5** Accessibility: axe-core on key pages in CI, plus a manual
  keyboard and screen-reader pass per release.

## Dependencies

- Upstream: Epic 01 (success questions, taxonomy), Epic 03 (schemas,
  fixtures), Epic 07 (`--json` CLI path), Epic 06 (fake runner, recorded
  fixtures).
- Downstream: Epic 07 (prompt iteration), Epic 06 (default model choices),
  Epic 15 (release gates).

## Risks / open questions

- Building expectations is slow, human work. Budget it, and start with 6
  entries (the smoke subset) and grow.
- Judge bias and variance. Run several samples, report confidence
  intervals, and calibrate with humans.
- Corpus licensing. Use permissively licensed repos only, and pin SHAs.
- Model drift. Re-run the baseline when providers update models. Record
  model IDs in reports.

## TODO

### Test infrastructure (shared)
- [ ] Vitest workspace config, coverage thresholds for `schema`,
      `inventory` and `pipeline` validators (≥ 90%)
- [x] Fake runner and recorded-output ("cassette") format shared with
      Epic 06. Record mode via `HIMYC_RECORD=1`
- [x] Local fixture git repo builder (for Epic 04 tests)
- [x] Playwright setup: fixture mode, both themes, a reduced-motion
      project, and axe integration
      _`apps/web/playwright.config.ts`: desktop + mobile projects, axe in both themes_
- [ ] A reduced-motion Playwright project
- [ ] Visual regression baseline workflow (update via label or command;
      stored in repo or as CI artifacts, decide)
- [ ] Performance harness: inventory on a 20k-line diff, diagram layout,
      diff-view scroll

### Golden corpus
- [ ] Corpus manifest format (`packages/fixtures/corpus/*.yaml`)
- [ ] Select the 6-entry smoke subset first, then grow to ~20 per the
      coverage table
- [ ] Write expectations for each entry (human)
- [ ] Synthetic prompt-injection repo and change (including injection
      inside *unchanged* files that investigation might read)
- [ ] At least 2 entries from a private repo of the owner's (not
      committed, local-only manifest) and 2 local-repo entries
- [ ] Script to fetch and pin each entry (via Epic 04) into a local cache
      for repeatable runs

### Eval harness
- [ ] `pnpm eval` runner: corpus × profile → stories (via CLI `--json`)
      → metrics → report
- [ ] Automated metric implementations (validity, coverage,
      classification P/R, ordering, evidence integrity, style lints)
- [ ] LLM-judge implementations (concept recall, hallucination,
      7-question answerability, readability), with versioned prompts
- [ ] Report generator: a per-entry table, aggregates, a diff against the
      baseline, cost/latency charts (Markdown)
- [ ] Baseline storage and comparison (`eval-reports/baseline.json`)
- [ ] Model comparison: Opus vs. Sonnet per role, and the Claude Code CLI
      vs. the API runner (same model), on the smoke subset. Feeds the
      defaults (A11)
- [ ] B vs. B+C investigation comparison (D14.7), with a report section
- [ ] Usage tracking per eval run (tokens, subscription estimate),
      displayed prominently
- [ ] Human review protocol: a form (Markdown or simple local page) where a
      reviewer reads a story, answers the 7 questions, and rates clarity,
      ordering and trust (1–5). Stored alongside reports

### Q&A evals
- [ ] 30-question set with expected key points and expected scope
- [ ] Metrics: ref validity, judge-scored correctness/groundedness, scope
      labelling accuracy, latency

## Definition of done

- CI runs deterministic tests (unit, integration, e2e, visual, a11y) on
  every PR.
- `pnpm eval` produces a comparable report on the corpus. A baseline exists
  for the chosen default profile, and the release gate thresholds are
  defined (Epic 15).
