# Epic 01 — Product Definition

> Status: DECIDED SCOPE — see [`decisions.md`](./decisions.md) (Q1–Q8 decided 2026-10-03).

## Purpose

Define what *How I Met Your Change* is, who it is for, what "good" means, and
what it deliberately is not. Every other epic should be able to settle a
product question by reading this file instead of guessing.

**One-line definition:** How I Met Your Change turns a Git commit or pull
request into an interactive, story-shaped technical explanation:
*problem → solution → the important implementation pieces → how it all fits
together → everything else that changed*.

It is a **change-understanding** product. It is **not** an AI code reviewer.

## Scope

### In scope (MVP)

- Input: one change, a commit or a PR, from GitHub (public or private,
  via "Connect GitHub") or from a local repository (Q4, Q5).
- A generated **Change Story** containing:
  1. **Problem**: what was wrong or missing, and who or what experienced it.
     Every claim is labelled with how well the evidence supports it.
  2. **Solution**: the conceptual change, shown before any code, usually with
     a diagram.
  3. **Meaningful changes**: a sequence of *concepts*, not diff hunks. They
     are ordered for teaching, not by file.
  4. **How it fits together**: a final synthesis, usually a flow.
  5. **Other changes**: everything left out of the main story, grouped and
     counted, and expandable down to the raw diff.
- **Story ↔ Diff** switching, with links both ways.
- **Contextual questions** tied to the step being read.
- **Model choice** behind a provider abstraction. MVP: Anthropic models
  through either the user's own Claude Code (Claude plan) or an Anthropic
  API key (Q3).
- **Context beyond the diff**: deterministic retrieval plus a bounded,
  read-only investigation of the repository, so the story can explain how
  things worked *before* (Q8).
- **Library and export**: past stories are kept locally, and any story can
  be exported as one self-contained HTML file to share (Q7).

### Out of scope (MVP) — explicitly

- Code review, bug finding, style nits, security scanning.
- Automatic PR comments, CI integration, bots.
- Team analytics, developer metrics, leaderboards.
- Real-time collaboration, accounts and multi-user workspaces.
- Explaining more than one change at a time, such as a release made of 40 PRs.
  This is a natural later direction, but not for the MVP.

## Personas and primary scenario

The default reader is a competent developer who is not familiar with this
part of the codebase (assumption A1 in `decisions.md`). Typical situations:

| Persona | Situation | What they need |
|---|---|---|
| Reviewer / teammate | "I have to review or approve PR #482 and I don't know this subsystem." | The why and the shape of the change before reading any line-by-line diff. |
| Newcomer | "I'm onboarding; I want to learn how the payments module works via its key changes." | Concepts and vocabulary, and how the pieces connect. |
| Archaeologist | "Why does this code look like this? What did commit `a1b2c3` actually do?" | The problem, with evidence, and what changed vs. what was noise. |
| Author | "I want to explain my change to someone." | A story they can check for accuracy and export as an HTML file. |

## Definition of success

After finishing a walkthrough, the reader can answer:

1. What problem was this change solving?
2. Who or what experienced the problem?
3. What solution did the developers choose?
4. Why does the solution work?
5. What are the important pieces of the implementation?
6. How do those pieces connect?
7. What changed that wasn't important to the main story?

These seven questions are the backbone of the schema (Epic 03), the pipeline
(Epic 07), the UI (Epic 09) and the evaluation rubric (Epic 14). The final
synthesis must explicitly hold an answer to each one.

## Core principles

1. **Story before code.** Problem and solution come before any line of code.
2. **A step is a concept, not a hunk.** One concept may point at several
   disconnected code ranges. One file may feed several concepts.
3. **Teaching order, not file order.** Order by prerequisites, causality,
   data flow and control flow, and say why the next step matters.
4. **Filter loudly, never hide.** The main story is curated on purpose. The
   product always says what it left out and lets the reader see it.
5. **Evidence over eloquence.** Every narrative claim carries an evidence
   level: *observed* (quotable from a source), *inferred* (strong inference)
   or *uncertain*. If the evidence is thin, say so. Never invent a user problem.
6. **Code is evidence, not the protagonist.** Code appears when it proves or
   illustrates a point: focused, highlighted, with the rest dimmed.
7. **Explicit about AI execution and data flow.** The user always knows which
   model, run by which mechanism, receives which code.
8. **Editorial, not SaaS.** Typography, spacing and motion do the work. No AI
   chrome. See Epic 08.

## Change significance model (product-level definition)

Every changed line belongs to exactly one tier:

| Tier | Meaning | Where it appears |
|---|---|---|
| **Meaningful** | The change carries the story: user-facing behavior, business logic, architecture, new concepts, data model, API behavior, important state, security/auth, important performance, significant configuration, tests that demonstrate new behavior. | As or inside a **Concept** in the main story. |
| **Supporting** | Needed to implement a meaningful change but not a story of its own: a helper, an adapter, supporting types, plumbing, error handling. | Attached to a Concept as "supporting changes" and reachable from it. Not a step of its own. |
| **Other** | Mechanical or incidental: formatting, import ordering, pure renames, generated files, lock files, snapshots, boilerplate, repetitive edits, simple test updates, dependency bumps with no meaningful behavioral effect. | The **Other changes** section, grouped and counted, expandable to the diff. |

Invariant: **coverage is total**. Every changed line is either in a Concept
(primary or supporting) or in an Other-changes group. The UI can always show
"N files / M lines are not part of the main story".

## Evidence model (product-level definition)

| Level | Meaning | Example |
|---|---|---|
| Observed | Directly stated or visible in a source the reader can open. | The PR body says "3DS cards fail at checkout"; a new test is named `retries_3ds_challenge`. |
| Inferred | A strong inference from code or context, with the reasoning stated. | "The retry loop was synchronous, so a slow provider blocked the queue" (from the removed `await` in the loop). |
| Uncertain | A plausible reading that isn't confirmed. Shown visibly hedged. | "This may have been motivated by …" |

If no source describes a user-visible problem, the Problem chapter must move to
the right level of abstraction (system, developer or operator problem). If it
still can't, it says plainly: "The change does not state its motivation.
Here's what the code suggests."

## Narrative voice (style guide summary — enforced in Epic 07 prompts)

- Plain, concrete, confident where evidence allows; hedged where it doesn't.
- Name code entities by their real names, set in monospace.
- Short paragraphs, roughly 60–120 words per narrative block.
- No hype ("elegantly", "robust", "seamless", "leverages"), no "This PR …"
  openers, no AI clichés ("delve", "in today's fast-paced …").
- Present tense for the code ("`PaymentOrchestrator` validates …"), past tense
  for history ("Before this change, checkout …").
- Each concept ends with a one-line *bridge*: what you just learned, and why
  the next step matters.

## Information architecture (story outline)

```
00  Title — what this change is, in one line (+ source, authors, size)
01  The problem
02  The solution (conceptual; before → after)
03… Concept steps (teaching order)
NN  How it fits together (synthesis + the 7 answers)
──  Other changes (filtered, counted, expandable)
```

Story mode and Diff mode are always one keystroke apart (Epic 09 and 11).

## Important design decisions

- **D1.1** Product unit = one change (a commit or a PR). A PR is treated as
  `merge-base(base, head)..head` plus PR metadata. A commit is `parent..commit`.
  A merge commit is diffed against its first parent, with a warning.
- **D1.2** The three-tier significance model above is part of the product, not
  an implementation detail. The UI must surface it.
- **D1.3** The evidence levels are part of the product. The UI renders them
  in a quiet, typographic way (Epic 08 and 09).
- **D1.4** The synthesis must contain explicit answers to the 7 success
  questions. They are generated and validated (Epic 07) and rendered
  (Epic 09).
- **D1.5** No code-review features in the MVP, even if a model offers
  "issues". The prompts forbid evaluative critique of the change.
  Neutral observations of risk *as part of explaining* are allowed, such as
  "this means retries are now at-least-once".

## Dependencies

- None upstream. Every other epic depends on this one.
- Decisions Q1, Q2, Q4 and Q7 in `decisions.md` refine scope.

## Risks / open questions

- **Hallucinated motivation.** This is the biggest product risk. Mitigation:
  the evidence model, the "insufficient evidence" path, and evaluation (Epic 14).
- **Over-filtering.** A meaningful change classified as "other" would make the
  story wrong while looking polished. Mitigation: the Other-changes section is
  always visible, each item carries a "why it's here" reason, and evaluation
  tracks classification recall.
- **Tiny changes.** A one-line fix doesn't need 7 chapters. The story must
  scale down: chapters can merge, and the "solution" may be the only concept.
- **Huge changes.** 5k+ lines and 100+ files. The story must scale up
  gracefully or clearly state its limits (Epic 07).
- **Persona tension.** Newcomer and maintainer want different depth.
  MVP: one default depth (A1). A depth setting comes later.

## TODO

- [x] Confirm decisions Q1–Q8 with the product owner and update this file.
- [ ] Write 3 **reference stories by hand**, as Markdown, for real public
      commits or PRs of different shapes. Use them as the target experience:
  - [ ] Small bug fix (≤ 30 lines) with a linked issue
  - [ ] Medium feature across layers (model → API → UI → tests), 300–1,000 lines
  - [ ] Refactor or architecture change with many mechanical edits
        (renames, moved files)
  - [ ] Hand them to Epic 03 (fixtures) and Epic 14 (golden corpus)
- [ ] Finalize the significance taxonomy (categories per tier) with 2–3
      examples each, and hand it to Epic 03 and 07.
- [ ] Finalize the evidence-level definitions and the user-facing wording for
      each level, such as "From the PR description" or "Inferred from the code".
- [ ] Write the narrative voice guide in full, with do/don't examples
      (target ~1 page), and hand it to Epic 07 as prompt input.
- [ ] Define scale-down rules for tiny changes (when chapters merge or are
      skipped).
- [ ] Define scale-up limits: what the MVP promises for large changes, and
      the wording shown when a change exceeds them.
- [ ] Define the "7 answers" format for the synthesis chapter (length, tone).
- [ ] Write the non-goals statement for the README (no code review, etc.).
- [ ] Review the completed MVP against the 7 success questions with 3–5 real
      developers. This feeds Epic 14's human evaluation protocol.

## Definition of done

- All open decisions that affect product scope are resolved and recorded.
- Reference stories, taxonomy, evidence wording and voice guide exist and are
  linked from Epics 03, 07, 08 and 14.
