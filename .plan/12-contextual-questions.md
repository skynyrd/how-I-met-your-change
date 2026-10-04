# Epic 12 — Contextual Questions

> Status: DECIDED. Q8 → answers use deterministic retrieval and may
> investigate the repository through read-only **RepoTools** (Epic 06),
> within a per-question budget.

## Purpose

Let the reader ask a question **about the step they're reading**, such as
"Why didn't they just use a database transaction?" Answer it in the context
of this change, this repository, this concept and the relevant code, and
point back to the code. This is **not** a chat app. It is marginalia that
talks back.

## Scope

In scope:
- The question affordance on every step, plus the global `?`/`/` shortcut
- Context assembly per question (story, concept, refs, code, prior Q&A)
- The answer schema with code references and evidence level, streamed
- Answer rendering inside the story, as sidenotes or inline notes, not
  bubbles
- Thread persistence per concept (local)
- Optional suggested questions (generated in S7, Epic 07)
- Retrieval beyond the diff: deterministic retrieval + RepoTools (Q8, decided)

Out of scope: a general chat about the repository with no step context.
(Q&A on the synthesis or the title card *is* allowed: the context is the
whole story.)

## Interaction design

```
  … You now know why keys exist. Next: where the key is stored.
  ─────────────────────────────────────────────────────────────
  Ask about this step  ▏Why not just use a DB transaction?      ↵
  ─────────────────────────────────────────────────────────────
  Q  Why not just use a DB transaction?
     A transaction can't span the call to Stripe: the charge happens
     outside your database, so a retry after a timeout would still hit
     Stripe twice. The key makes *Stripe* deduplicate {{ref:R7}} …
     ○ Inferred from PaymentService.ts:41–48 · Stripe call outside tx
                                                      ↳ focus code
```

- The input is a `QuietInput` under the step (Epic 08), not a floating chat
  box.
- The answer appears **in the reading flow**, under the step, styled as an
  annotated note. Its code refs focus the stage, the same way story refs
  do.
- The thread for that concept stays attached to the concept. A small
  margin marker ("2 questions") shows on the rail.
- Follow-ups continue the same concept thread.
- "Couldn't determine" answers are first-class: the answer says what is
  unknown and what would settle it.

## Context assembly

```
QuestionContext =
  story digest (headline, problem headline, solution headline, concept titles+theses, synthesis summary)
+ current concept (full: body, why, claims, refs → code with enclosing symbols, supporting units)
+ neighbor concepts (titles + theses, and full content of `requires` targets)
+ thread history (previous Q/A in this concept, truncated)
+ deterministic retrieval for the question: definitions of symbols mentioned, grep hits for named identifiers, related tests
+ S2b investigation findings already in the story
+ RepoTools available during the answer (budget e.g. 8 calls / 120 KB), for "where else…?" / "what did it do before…?" questions
```

The packer (Epic 05) builds it with a budget, and the stable prefix (story
digest + concept) is cached via provider prompt caching where available
(Epic 06), so follow-ups are cheap.

## Answer schema

```ts
interface Answer {
  answer: RichText;                 // ≤ ~180 words by default; tokens {{ref:…}} allowed
  refs: CodeRef[];                  // must resolve (Epic 03 validator); may reference retrieved files (Q8)
  evidence: Evidence;               // observed | inferred | uncertain
  scope: 'this-change' | 'repository' | 'general-knowledge';  // be honest about what the answer is based on
  followUps?: string[];             // 0–2 suggestions
}
```

Streaming: the text streams first (`streamText`), then a final structured
pass validates refs. Alternatively, use a runner's native streaming
structured output where available. Decide during implementation; the
simplest robust path is preferred.

## Important design decisions

- **D12.1** Questions are always **anchored** (concept, chapter or
  synthesis). The anchor decides the context. No unanchored chat.
- **D12.2** Answers are grounded. The prompt requires citing refs for
  claims about this code, labeling general knowledge as such, and saying
  "the change doesn't show this" when appropriate. The validator rejects
  unresolved refs (one repair, then drop the bad refs with a warning).
- **D12.3** Same anti-goals as the pipeline: no code review, no "this
  could be improved by …" unless explicitly asked, and even then framed as
  explanation.
- **D12.4** Threads are persisted locally with the story. They are never
  sent anywhere except the chosen model provider, as part of follow-up
  context.
- **D12.5** The questions role uses a fast model by default (router role
  `questions`). If the Bridge runner (mode J) is the only runner,
  questions use the strategy decided in Epic 06.

## Dependencies

- Upstream: Epic 03 (schemas), Epic 05 (packer `question` profile, and
  `FileAccessor.grep` for Q8), Epic 06 (runners, streaming, caching),
  Epic 07 (story context, suggested questions), Epic 08 (primitives),
  Epic 09 (anchoring and placement), Epic 13 (egress notice for
  retrieval).
- Downstream: Epic 14 (Q&A eval set).

## Risks / open questions

- Tool use makes answers slower (several tool turns). Stream tool progress
  ("Looking at `RetryPolicy.ts`…") so waiting feels like reading over
  someone's shoulder. Keep the budget small.
- Prompt injection via repo content read by tools. The tools are
  read-only and network-free, so impact is limited to a misleading answer.
  Refs are validated (Epic 13).
- Latency expectations. Target first token in under 2.5 s on API runners.
  CLI runners will be slower; show honest progress.
- Users may try to use it as a general chat. Answers stay anchored, but
  shouldn't refuse benign tangents ("what's an idempotency key in
  general?"). Answer briefly with `scope: general-knowledge`.

## Implementation status (2026-10-04)

Shipped: ask box under every step and "Ask about this note" in every tooltip (since the reader review it opens a compact box under the note itself; the note's answers stay under it and its row in the notes list counts them, the step's box then steps aside); model + effort per question (remembered per browser); streamed answers (SSE) rendered from a safe Markdown subset; per-step threads persisted with the story; suggested questions from the present stage; RepoTools for answers when the repository is reachable. Not yet: structured answers with code refs and evidence levels, answer refs that focus the code, a global `?`/`/` shortcut, question counts on the stepper.

## TODO

- [ ] `packages/qa`: `StoryAnalyst.answerQuestion(story, anchor, question,
      thread, profile, {signal}) → AsyncIterable<AnswerEvent>`
- [ ] Context builder using the Epic 05 packer `question` profile, with
      the stable-prefix ordering for caching
- [ ] Deterministic retrieval per question: extract identifiers from the
      question and concept; `git grep` on the head tree; symbol definitions
      via tree-sitter; budgeted inclusion; new files become `ContextFile`s
      so refs resolve
- [ ] RepoTools during answers (both runners, Epic 06), with a per-question
      budget, tool progress events in the stream, and a tool trace stored
      with the answer
- [ ] Persist new context files discovered by answers into the story's
      diff bundle (so exports include them)
- [ ] Prompt v1 (grounding rules, scope labels, anti-goals, length), plus
      few-shot examples
- [ ] Streaming path + final validation of refs and evidence. Repair or
      drop invalid refs
- [ ] API routes (Epic 02): `POST /questions`, SSE answer stream,
      cancellation
- [ ] Thread persistence (`stories/<id>/qa/<threadId>.json`), and reload
      with the story
- [ ] UI: `<AskThisStep>` (QuietInput + keyboard), `<AnswerNote>`
      (streaming text, ref tokens, evidence marker, scope label,
      follow-ups), thread list per concept, rail markers
      _Done: the step's box and a compact box under each note (answers under the note, "· n answers" in the notes list), streaming text. Open: ref tokens, evidence markers, scope labels in answers_
- [ ] Suggested questions (from S7) shown as quiet text links under the
      input. Never more than 3
- [ ] Error states: runner unavailable, rate limited, cancelled, with
      retry
- [ ] Tests: context builder snapshots; fake-runner streaming; ref
      validation; Playwright ask-and-follow-up flow on a fixture
- [ ] Eval set (with Epic 14): 30 question/answer expectations across the
      golden corpus, covering why/how/where/what-if/general-knowledge
      types

## Definition of done

- On fixtures and corpus stories, questions get grounded answers that cite
  resolvable code, appear inline in the story, stream, persist, and never
  turn the UI into a chat window.
