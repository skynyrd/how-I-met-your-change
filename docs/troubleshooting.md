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

- **Claude Code took too long to answer** — one call (10 minutes each by
  default) got no answer. The failure lists the facts:

  | Fact | Example |
  |---|---|
  | Call | Sorting the changes, batch 2 |
  | Model | Opus 5.5 at xhigh effort |
  | What it was doing | Claude Code never started answering · the model was still thinking (48,210 characters so far) · Claude Code had printed nothing for the last 9 min · Claude Code retried the API 6 times (overloaded_error 529) |
  | Claude Code said | its last stderr lines |
  | Log | the call's diagnostics log |

  API retries mean Anthropic's API was busy or limiting requests: try again
  later. "Never started" usually means `claude` is waiting for something it
  can't ask here; run `claude -p "hi"` in a terminal. Still thinking or
  writing means the call needed more time: use a lower effort, a smaller
  range, or a longer limit with `HIMYC_CALL_TIMEOUT_MS` (milliseconds).
  Finished stages are kept, so **Try again** picks up where it stopped.
  When one call fails, the calls running beside it are stopped as well, so
  they don't keep using your plan.

- **Claude Code is not installed** — install it and make sure `claude` is on
  your PATH (the same PATH the terminal running `himyc` has).
- **Claude Code is not logged in** — run `claude auth login`.
- **Your Claude plan's usage limit was reached** — wait for the reset and run
  the same command again: finished stages are cached.
- **This change is big** — stories work best below ~8,000 story-relevant
  lines, so a bigger change stops before any model reads it (the consent
  preview's Size row warns you first). Pick a smaller range, press **Tell it
  anyway** in the browser, or pass `--allow-large` in the terminal. In your
  library the run waits as "A big change in <repo> waits for your OK".
- **himyc can't save stories in …** — the stories folder (Settings → Where
  stories are saved) is missing or can't be written to, for example a disk that
  is not connected. A story stops with this before any model is called, so no
  plan usage is lost. Connect the disk, or choose another folder in Settings or
  with `himyc settings --stories-dir`; `himyc doctor` shows the folder in use.
  Stories left in the old folder come back when you point the setting at it.
- **The library is empty after I changed the stories folder** — you left the
  stories in the old folder (*Move the stories* was off), so they are no longer
  listed. Choose the old folder again in Settings, or move its story folders
  into the new one. When the chosen folder is missing, the library says "Your
  stories folder can't be used now" above the (empty) list.
- **Refusing to run: unexpected tools were loaded** — Claude Code loaded
  something the isolation check didn't expect (for example a newer Claude Code
  with a new built-in). Update How I Met Your Change, or report the message.
- **The browser shows an old version of the reader** — `himyc` rebuilds the
  reader automatically when its source is newer than the build (you'll see
  "Building the reader…"). If you run it from somewhere else, run
  `pnpm build:web` yourself.
- **N changes could not be classified** — the sorting answer for those units
  stayed unusable even after retries; they are listed under Other changes. A
  different sorting model (Settings → Sorting the changes) usually helps on very large
  changes.
- **Open stories through the link himyc prints** — the page was opened without
  the launch token. Use the link from the terminal, or run `pnpm himyc open`.
- **Reader link expired** (in the top bar, or as a page) — the page's link is
  from an earlier launch of himyc; each launch has its own token. Run
  `pnpm himyc open` for a fresh link. Your stories are all still there.
- **Claude Code (login not confirmed)** with a grey dot — `claude auth status`
  didn't say whether you are logged in. Stories may still work; if they fail
  to start, run `claude auth login`.
- **A story used more of your plan than expected** — run `himyc usage` (or
  `himyc usage <id>`) to see each call: its input, how much came from the
  prompt cache, output (thinking included) and turns. Effort and the size of
  the change matter most; a call marked "needed a second full call" had to
  be repaired. [Token use](token-usage.md) lists the options that trade
  quality for tokens.

## A story looks wrong

- Every unit of the change is somewhere: in a step, as supporting code, or in
  **Other changes** with a reason. If something important landed in Other
  changes, the reason says why.
- A problem marked "not stated; inferred from the code" means the change had
  no description of why it was made.
- A story that could only be partly written says "Parts of this story could
  not be written." under its headline; its warnings fold into one line ("2
  notes about this story") that you can open. A step that could not be written
  still shows its code, with each block's one-line summary as its note.
- Re-telling the same change with a different model or effort creates a
  separate story; with the same settings, cached stages are reused.
