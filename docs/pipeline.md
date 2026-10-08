# The analysis pipeline

Code: `packages/inventory` (diff → inventory), `packages/pipeline` (inventory →
story), `packages/schema` (the contract and its validators).

## Inputs

`analyzeChange()` receives the change's source and metadata, a little
repository context, the **inventory** and a **reader** for files before and
after the change. It returns a `ChangeStory` and a `DiffBundle`.

## IDs instead of coordinates

| ID | Meaning | Example |
|---|---|---|
| `F` | changed file | `F3` |
| `H` | hunk of a file | `F3.H2` |
| `L` | line of a hunk | `F3.H2.L14` |
| `U` | change unit (one per hunk) | `U17` |
| `X` | an unchanged file the model read for context | `X2` |
| `R` | a code reference (a span of lines) in the story | `R5` |
| `C` | a concept | `C3` |
| `P` | a claim | `P1` |

The prompts show code in a labelled format (`### U4 F2 src/a.ts`, `@@ F2.H1`,
`L3 + const x = 1;`). Every reference the model writes is an ID or a pair of
IDs; the engine resolves them and rejects any that don't exist. Quotes from
the PR description or commit messages must be verbatim — they are checked
against the text.

## Writing: Simplified Technical English

Every text a reader sees is written in **ASD-STE100 Simplified Technical
English**: simple words with one meaning each, one topic per sentence, at most
20 words for a procedure and 25 for a description, at most 6 sentences per
paragraph, active voice, simple tenses, no noun clusters of more than three
words, lists for sequences. The rules (`STE` in `prompts.ts`) are part of the
system prompt of every call — each stage, each follow-up and each question.
Code identifiers and names keep their exact spelling, and quotes stay
verbatim.

## Stages

1. **Set aside (pretriage)** — deterministic. Units with hard mechanical
   signals (lockfile, generated, vendored, minified, binary, snapshot) go
   straight to *Other changes* with their reason, and are never sent.
   While the setting **Explain the tests** is off (the default), test files
   (by path and name, the `test-file` signal) go there too ("Tests are not
   explained"), and a test the sorting step recognises is moved to *Other*
   as well: tests are neither sent for writing nor annotated. Their diff
   stays in the Diff view.
2. **Sort (triage)** — every remaining unit gets a tier (meaningful,
   supporting, other), a category and a one-line summary; only units set
   aside as *other* get a reason too, since that is the only place readers
   see one. The first batch also
   writes a **brief**: what the humans said the problem and intent were, with
   verbatim quotes, and the project's vocabulary. Changes are sorted in
   batches of at most 40 units, two at a time. The category decides the tier,
   so a mismatched tier is corrected rather than rejected; units an answer
   missed get a short follow-up call of their own; a batch whose answer is
   unusable is split in half and retried. Anything still unsorted is listed
   under *Other changes* with that reason and a warning — the story never
   fails because of one bad batch.
3. **Investigate** — skipped for small changes (under 10 relevant lines) or
   with `--no-investigation`. Otherwise the model can call read-only
   **RepoTools** — read a file before or after the change, list a directory,
   grep, find a symbol — within a budget (25 calls, 400 KB), to answer: how is this code
   reached, how did it behave before? Files it reads become `X` context files
   that the story can cite. Every round of tool calls re-reads the whole
   conversation, so the prompt asks for all the reads it already knows it
   needs in one turn, and for line ranges rather than whole files.
   `read_file` never sends the same lines twice in one call: lines already
   shown are left out ("… lines 10–50 shown above …"), unless the model asks
   again with `reread`.
4. **Structure** — meaningful units become **concepts** (with kicker, title,
   thesis and the units they cover), supporting units are attached to them,
   and a **teaching order** is chosen that respects "requires" relations.
5. **Narrative** — the headline, the **problem** (perspective, who was
   affected, claims with evidence levels: observed / inferred / uncertain; an
   undocumented motivation is labelled as such) and the **solution** (with an
   optional before → after diagram and why it works). "Who it affected" names
   who is impacted in one sentence, then — when the problem shows in a flow a
   person goes through — that **user flow** as a list: what the person does,
   what the system does in reply, and the step where the problem shows. A
   problem outside any user flow (internal code, a build, a refactor) gets the
   sentence only.
6. **Present** — one call per concept, two at a time: the step's text, its
   code references, why it's done this way, and an ordered **walkthrough**
   of short notes (≤ 180 characters) anchored on changed lines. The reader
   shows the step's change as one diff block per hunk with the notes as
   numbered markers on their lines (the open one a row under its line), so
   the prompt lists the step's hunks (`<step_hunks>`,
   in reading order — only hunks whose changed lines the prompt's code
   section actually shows, so the model never has to guess a line id) and
   asks for **at least one note per hunk**, top to
   bottom, hunk by hunk — a big hunk may get more, a hunk that only deletes
   gets its note on a deleted line; typically 2–14 notes. Notes never
   explain code comments: a comment already explains itself, so a note
   anchored on a comment line is dropped, and a hunk that only changes
   comments needs no note (a note on the code next to a comment is fine). A hunk the body
   cites is shown too, so it needs a note as well. If the answer leaves
   hunks without a note, a **follow-up call** asks for just those notes: it
   sends the step's thesis, the notes written so far and only the code of
   the hunks without one (not the whole step again), and returns only the
   new notes. A gap that is still there is accepted: the reader fills it
   with the unit's triage summary ("Summary of this change", a hollow
   marker), or, when a unit has none, with a factual note ("Not summarised:
   +4 −2 lines in `OrderService.kt`."). Every changed block therefore has a
   note.
7. **Synthesis** — a summary, a flow diagram of how the pieces connect, and
   seven answers (problem, who was affected, solution, why it works, key
   pieces, how they connect, what else changed).

   Every stage that draws a diagram (problem, solution, steps, synthesis)
   gives each node its **group**: the application, service or library that
   owns it, taken from the file paths, module and package names, the
   repository, or — for code elsewhere — the client, URL, topic or queue it
   is reached through, and named the same in every diagram. The reader draws
   each group as a region around its nodes. An end-to-end flow across
   applications with calls and replies in order (at least 3 participants and
   5 messages) is drawn as a **sequence**: participants left to right, the
   messages in time order (≤ 8 participants are accepted); a short flow stays
   a flow.
8. **Check (assemble)** — text over a length cap is first rewritten in one
   small **shorten** call for the whole story (see [Lengths](#lengths)).
   Then the story is assembled and validated: total
   coverage (every unit is in a concept, supporting or *Other*), all
   references resolve, quotes are verbatim, the teaching order is valid,
   diagrams are within limits. Text over a length cap is **fitted** (cut at
   a sentence, else a word, with "…") — length is cosmetic and never makes
   a story partial. Structural problems become warnings in words, **one line
   per kind with a count** ("2 links in the text point at nothing."), never
   internal paths; repeated stage warnings collapse the same way. A story is
   **partial** only when a part of it could not be written (the problem and
   solution, a step, or the synthesis); a step that couldn't be written is
   shown with its code and a short summary. A structural problem in a story
   that was written in full is a warning, not "partial".

## Validation and repair

Each call asks Claude Code for structured output against a JSON schema (kept
to a portable subset). The answer is parsed with Zod and checked
semantically ("unit U9 was not listed", "C2 requires C1, so C1 must come
first"). If anything fails, the model gets **one repair round** with the
exact problems. A repair is a second full call (the whole prompt, the first
answer and the problems), so it is kept for answers that are actually
broken. A stage that still fails degrades the story instead of failing it
where possible. `himyc usage` marks the calls that needed one.

Some checks are **advisory**: lengths ("note 3 is 254 characters; keep it
under 180"), walkthrough coverage and order ("this hunk has no note: F2.H3
(lib/order_flow.dart)"), notes on lines that don't exist. They **never start
a repair on their own**: an answer that only has advisory issues is
accepted. When a hard problem needs a repair anyway, they are listed with it,
which costs no extra call. What is left is handled more cheaply:

| Left over | Handled by |
|---|---|
| Hunks without a note | One follow-up call per step with only those hunks' code (`present:C2:notes`), at most `high` effort |
| Text over a cap | One `assemble:shorten` call for the whole story with only the texts, at `low` effort; then fitting |
| A note on a line that doesn't exist | Dropped at assembly |
| Notes out of order | The reader numbers notes in display order anyway |

Follow-up calls are optional: if one fails, the story keeps its fallback
(summary notes, fitting) instead of failing — unless you stopped the run.

### Lengths

Prompts ask for clearly less than the reader's caps (`PROMPT_BUDGETS` in
`prompts.ts` vs `LIMITS` in `@himyc/schema`), counted in visible characters
(markup and `{{tokens}}` don't count):

| Field | Prompt asks for | Cap |
|---|---|---|
| headline | ≤ 110 | 140 |
| concept thesis | ≤ 160 | 240 |
| bridge (learned / next) | ≤ 160 | 240 |
| walkthrough note | ≤ 180 | 240 |
| diagram label / sublabel | ≤ 24 / 32 | 28 / 40 |
| diagram group (application) | ≤ 24 | 32 |
| prose block | 40–110 words | 1200 |

Text over a cap is collected from every stage and sent in one small
**shorten** call: each text with its key, its cap and the prompt's target;
the answer must keep every `{{token}}` and stay under the cap. Whatever is
still too long (or if the call fails) is fitted at assembly: whole sentences
when that keeps at least half, else whole words (or,
inside a long identifier, the part before a `.` or `(`) and "…". A `{{token}}`
is never cut in half, and a `code` span or **strong** run that is cut is
closed rather than dropped, so a note that is mostly code keeps its code.

## Caching and story IDs

- **Stage cache** — every call's result is stored under a hash of
  `(pipeline version, stage, runner, model, effort, system prompt, prompt,
  tool budget)`. Re-running a story — or resuming after a usage limit — only
  calls the model for stages whose input changed. Bumping the prompt version
  re-runs only the stages whose prompts changed.
- **Prompt cache** — Claude Code caches the start of each request, so every
  turn of a call reads the conversation so far from the cache (cheaper than
  fresh input). Separate stages can't share it: each stage's JSON schema is
  a tool definition, and tools come first in the cached prefix. See
  [Token use](token-usage.md).
- **Story ID** — a hash of the source, base/head commits and the model
  profile (models and effort per role). The same change told with the same
  models has the same ID, which is why the reader can open `/s/<id>` before
  the analysis finishes.

## Progress

The Claude Code runner reports what each call is doing (queued, launching,
started, thinking, writing, using a tool, silent) and streams the structured
answer as it is written. The pipeline's `ProgressTracker` turns that into:

- a **fraction** per stage where it can be counted honestly: units sorted
  (counted in the partial answer as they appear), steps written;
- a **summary** of the moment, read from the partial answer: the file being
  sorted and its summary, the concept being named, the problem headline, the
  step being written, the question being investigated.

Stages that can't be counted show a sliding bar, never an invented
percentage. Progress events also carry the **model that answers** the stage,
as Claude Code reports it in its init event (`claude-opus-5-5`), so
the running page and the CLI can say "with Opus 5.5".

## Which model wrote it

Every `StageRecord` in the story's provenance keeps the model that was asked
for (`opus`), the model that actually answered (`servedModel`,
`claude-opus-5-5`) and the effort. A stage served from the cache keeps what
was recorded when it ran. Answers to questions record their `servedModel`
too. Everything human-facing names models with `modelLabel()` from
`@himyc/schema` ("Opus 5.5", "Sonnet 5.5").

## Questions

`answerQuestion()` (`packages/pipeline/src/questions.ts`) builds the context
for a reader's question: the whole story in brief, the focused step in full
(text, notes, its code), the note being read, earlier questions in the same
thread. It runs as a plain-text call on the **questions** role (default
Sonnet) and may use the same read-only RepoTools (8 calls) when the
repository can be reopened.
