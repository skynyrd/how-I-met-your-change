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

## Stages

1. **Set aside (pretriage)** — deterministic. Units with hard mechanical
   signals (lockfile, generated, vendored, minified, binary, snapshot) go
   straight to *Other changes* with their reason, and are never sent.
2. **Sort (triage)** — every remaining unit gets a tier (meaningful,
   supporting, other), a category and a one-line summary. The first batch also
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
   that the story can cite.
4. **Structure** — meaningful units become **concepts** (with kicker, title,
   thesis and the units they cover), supporting units are attached to them,
   and a **teaching order** is chosen that respects "requires" relations.
5. **Narrative** — the headline, the **problem** (perspective, who was
   affected, claims with evidence levels: observed / inferred / uncertain; an
   undocumented motivation is labelled as such) and the **solution** (with an
   optional before → after diagram and why it works).
6. **Present** — one call per concept, two at a time: the step's text, its
   code references, why it's done this way, and an ordered **walkthrough**:
   2–6 short notes, each anchored on a changed line of the new code. The
   reader shows these as the numbered tooltips.
7. **Synthesis** — a summary, a flow diagram of how the pieces connect, and
   seven answers (problem, who was affected, solution, why it works, key
   pieces, how they connect, what else changed).
8. **Check (assemble)** — the story is assembled and validated: total
   coverage (every unit is in a concept, supporting or *Other*), all
   references resolve, quotes are verbatim, the teaching order is valid,
   diagrams are within limits. Problems become warnings; a step that couldn't
   be written is marked and shown with its code and a short summary.

## Validation and repair

Each call asks Claude Code for structured output against a JSON schema (kept
to a portable subset). The answer is parsed with Zod and checked
semantically ("unit U9 was not listed", "annotation at F2.H1.L40: no such diff
line"). If anything fails, the model gets **one repair round** with the exact
problems. A stage that still fails degrades the story instead of failing it
where possible.

## Caching and story IDs

- **Stage cache** — every call's result is stored under a hash of
  `(pipeline version, stage, runner, model, effort, system prompt, prompt,
  tool budget)`. Re-running a story — or resuming after a usage limit — only
  calls the model for stages whose input changed. Bumping the prompt version
  re-runs only the stages whose prompts changed.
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
percentage.

## Questions

`answerQuestion()` (`packages/pipeline/src/questions.ts`) builds the context
for a reader's question: the whole story in brief, the focused step in full
(text, notes, its code), the note being read, earlier questions in the same
thread. It runs as a plain-text call on the **questions** role (default
Sonnet) and may use the same read-only RepoTools (8 calls) when the
repository can be reopened.
