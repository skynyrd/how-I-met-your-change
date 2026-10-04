# Troubleshooting

Start with `pnpm himyc doctor` (or the **Doctor** page — the "Claude Code"
dot in the top bar links to it). It checks Node.js, git, Claude Code (version
and login) and GitHub access, and lists the most recent Claude Code calls.
None of these checks uses model quota.

## A stage looks stuck

Look at the step's live line and at **Recent Claude Code calls** in Doctor:

| You see | Meaning | What to do |
|---|---|---|
| "Waiting for a free Claude Code slot" | Two calls are already running | Wait |
| "Starting Claude Code…" for long, then **Claude Code is quiet** / "never started" in Doctor | `claude` launched but never began a session | Run `claude -p "hi"` yourself in a terminal: it may be asking for a login, a terms update or a trust confirmation. Check the stderr lines shown in the notice |
| "Claude is thinking · 2m" | The model is working; higher effort and larger changes think longer | Wait, or use a lower effort / faster model next time |
| "Claude is writing" with a moving count | Output is arriving | Wait |
| Doctor shows the call ended with an error | The error is listed | See below |

Each call's log is in `<data dir>/logs/` (timings, event types, stderr — no
code, no answers). If you report a problem, that file is the most useful thing
to attach.

## Common errors

- **Claude Code is not installed** — install it and make sure `claude` is on
  your PATH (the same PATH the terminal running `himyc` has).
- **Claude Code is not logged in** — run `claude auth login`.
- **Your Claude plan's usage limit was reached** — wait for the reset and run
  the same command again: finished stages are cached.
- **The change is too large** — stories work best below ~8,000 relevant
  lines. Pick a smaller range, or pass `--allow-large`.
- **Refusing to run: unexpected tools were loaded** — Claude Code loaded
  something the isolation check didn't expect (for example a newer Claude Code
  with a new built-in). Update How I Met Your Change, or report the message.
- **The browser shows an old version of the reader** — `himyc` rebuilds the
  reader automatically when its source is newer than the build (you'll see
  "Building the reader…"). If you run it from somewhere else, run
  `pnpm build:web` yourself.
- **N changes could not be classified** — the sorting answer for those units
  stayed unusable even after retries; they are listed under Other changes. A
  different sorting model (`--light-model sonnet`) usually helps on very large
  changes.
- **Open stories through the link himyc prints** — the page was opened without
  the launch token. Use the link from the terminal, or run `pnpm himyc open`.

## A story looks wrong

- Every unit of the change is somewhere: in a step, as supporting code, or in
  **Other changes** with a reason. If something important landed in Other
  changes, the reason says why.
- A problem marked "not stated; inferred from the code" means the change had
  no description of why it was made.
- Warnings at the top of the story list stages that could only be partly
  written.
- Re-telling the same change with a different model or effort creates a
  separate story; with the same settings, cached stages are reused.
