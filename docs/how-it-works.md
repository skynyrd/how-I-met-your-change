# How it works

Everything runs on your machine. The only thing that talks to a model is
**your own installed Claude Code** (`claude`), using your own login and plan.

```
 you ──▶ himyc <input>  or  the browser's "New story" page
          │
          ▼
 ┌─────────────────────────── local engine (127.0.0.1) ──────────────────────────┐
 │ 1. Source      read the change from git (local repo or GitHub)                 │
 │ 2. Inventory   parse the diff into files, hunks, lines and change units — IDs  │
 │ 3. Consent     show what would be sent; nothing leaves until you accept        │
 │ 4. Pipeline    a few Claude Code calls turn the inventory into a story          │
 │ 5. Store       story + diff bundle saved in your data directory                │
 └───────────────┬───────────────────────────────────────────────────────────────┘
                 │ HTTP + server-sent events (per-launch token)
                 ▼
          the reader in your browser: progress → story (stepper) → questions
```

## 1. Reading the change

`himyc` accepts a GitHub pull request, commit or compare URL (`owner/repo#123`
works too), or a local path, revision or range (`.`, `HEAD~1`,
`main..feature`, `main...feature`, `~/code/app@a1b2c3`). In the browser, the
**New story** page lets you browse to a repository and pick a commit, a branch
(compared with the default branch, like a pull request) or any range.

- **Local repositories** are read with plain, read-only git commands. Repository
  hooks are always disabled, and revisions that look like git options are
  refused.
- **GitHub** changes use the GitHub API for the title, description, commits and
  linked issues, and a cached, blobless clone for the code. A token is taken
  from `GITHUB_TOKEN`/`GH_TOKEN` or `gh auth token` when available; public
  repositories work without one.

The result is the unified diff, the change's metadata, a little repository
context (README excerpt, `.gitattributes`) and a **reader** that can open any
file before or after the change.

## 2. The inventory: everything gets an ID

The diff is parsed into an **inventory**:

- files `F3`, hunks `F3.H2`, lines `F3.H2.L14`
- **change units** `U17` — the pieces the story is made of (one per hunk)
- **signals** per unit: lockfile, generated, vendored, minified, binary,
  snapshot, whitespace-only, comment-only, import-only, rename…

From here on, the model never sees or writes raw line numbers. It cites IDs,
and the engine checks every ID it receives. This is the single most important
rule of the system: **the model selects; it never invents coordinates.**

## 3. Consent

Before the first model call for a repository, you see an **egress preview**:
which repository, how many files and kilobytes of diff, what else is included
(description, commit messages, linked issues, a README excerpt), whether the
model may read more files, which files are *never* sent (lockfiles, generated
and vendored files, binaries), how billing works and the data policy. Nothing
is sent until you accept. The answer is remembered per repository.

## 4. The pipeline

A **compact** plan of about 6 + N Claude Code calls (N = number of concepts):

| Stage | What happens | Model role (default) |
|---|---|---|
| Set aside | Mechanical units (lockfiles, generated…) go straight to "Other changes" — never sent | — |
| Sort | Every remaining unit is classified: meaningful, supporting or other, with a one-line summary; plus a brief of what the humans said | sorting (Haiku) |
| Investigate | For non-trivial changes, the model may read other files through read-only tools to understand how the code was reached and how it behaved before | analysis (Opus) |
| Structure | Group units into **concepts** and choose the order to teach them | analysis |
| Narrative | Write the headline, the problem (with evidence) and the solution | writing (Opus) |
| Present | Write each concept's step: text, code references and an ordered **walkthrough of notes** on changed lines — one call per concept, two at a time | writing |
| Synthesis | "How it fits together": a summary, a flow diagram and seven answers | writing |
| Check | Assemble the story and validate every reference, quote and ID | — |

Each answer is validated against a JSON schema and against the inventory. If
something is wrong, the model gets one chance to repair it with the exact
problems listed. Finished stages are cached, so re-running a story (or
resuming after a usage limit) doesn't repeat finished work. Details:
[the pipeline](pipeline.md).

While it runs, the engine streams **progress**: for each stage, a bar (a real
count where one exists — units sorted, steps written), a one-line summary of
what Claude is doing right now (read from its partially streamed answer), the
files it reads, and a warning if Claude Code goes quiet.

## 5. The story

The saved result is a **ChangeStory** (the narrative, concepts, references,
claims with evidence, diagrams, the classification of every unit) plus a
**diff bundle** (the inventory and any extra files the model read). Every
unit of the change appears in the story — either in a concept, as supporting
code, or under **Other changes** with the reason it was set aside. Nothing is
hidden.

## 6. Reading it

The reader is a **horizontal stepper**: The problem → The solution → one step
per concept → Big picture → Other changes. Each code step shows the change
as **git-diff blocks, before on the left and after on the right**, with
numbered notes on the lines they explain. The active note opens as a tooltip;
→ / ← walk through the notes and then the steps. A **Diff** view shows the
plain diff, connected back to the story.

## 7. Asking questions

Under every step — and from every note's tooltip — you can ask a question.
The engine sends Claude the whole story in brief, the step in full (its text,
notes and code), the note you asked about and earlier questions in the same
thread; Claude may also read other files of the repository (read-only). The
answer streams in under the step and is kept with the story. You choose the
model and effort for each question.

## What it deliberately does not do

- It doesn't review code, score it or suggest improvements (unless you ask a
  question that asks for it).
- It doesn't invent a motivation: when a change doesn't say why it was made,
  the story says so and marks the problem as inferred from the code.
- It never reads, stores or forwards your Claude credentials — it runs your
  `claude` binary, which uses its own login.
