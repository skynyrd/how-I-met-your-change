# How Claude is run

Code: `packages/models` (runner, router, validation), especially
`src/claude-code/runner.ts`.

## Your own Claude Code, nothing else

The engine runs the `claude` binary you installed, with the login you already
have. It never reads, stores or forwards your Claude credentials, and it
doesn't pass its own secrets (GitHub token, API keys) to `claude`. Usage
counts against your Claude plan's limits. (An Anthropic API runner exists in
the code and is tested with fixtures, but isn't wired into the app yet.)

## One call, locked down

Each model call is one `claude -p` process:

```
claude -p --output-format stream-json --verbose --include-partial-messages
       --model <model> [--effort <level>]
       --system-prompt-file <tmp>/system.md
       --tools "" --safe-mode --strict-mcp-config
       --disable-slash-commands --no-session-persistence --max-turns <n>
       --json-schema '<schema>'
       (--mcp-config <tmp>/mcp.json --allowedTools mcp__himyc | --disallowedTools "mcp__*")
```

- It runs in an **empty temporary directory** — never in your repository.
- The prompt goes over stdin; the system prompt replaces Claude Code's own.
- **No built-in tools** (`--tools ""`), no slash commands, no session saved.
- `--safe-mode` switches off your personal settings, hooks and MCP servers.
  If safe mode also drops our own tools server, the runner falls back to
  `--restricted`.
- The environment is an **allowlist** (PATH, HOME, locale, proxy and
  certificate variables, `CLAUDE_CONFIG_DIR`…).
- **Fail closed**: the first event Claude Code prints lists the tools and
  MCP servers it loaded. If anything beyond ours is there, the call is killed
  before any work happens.

## Repository tools over MCP

When a stage (or a question) may read the repository, the engine starts a
small **MCP server inside its own process** — on 127.0.0.1, a random port and
a secret path, one per call — and gives Claude Code its address. The tools
(`read_file`, `list_dir`, `grep`, `find_symbol`) are read-only, work on git objects (before
or after the change), and are budgeted per call. They tell Claude Code so
(`readOnlyHint`), and they remember what the call has already been shown:
`read_file` leaves out lines it sent earlier in the same call. Every call is
recorded and shown in the progress view.

## Models and effort

Roles map to models through a profile built from your settings (the
**Settings** page or `himyc settings`, stored in `<data dir>/settings.json`):

| Role | Used for | Default |
|---|---|---|
| analysis | investigation, structure | `opus` |
| writing | narrative, steps, synthesis | `opus` |
| light | sorting the changes | same as analysis and writing |
| questions | answering questions | same as analysis and writing |

The settings are global: there is no choice per story or per question. In a
terminal, `--model` and `--effort` change one run only. Haiku is never used:
it is not offered, and the engine refuses it in settings and flags. Aliases
(`opus`, `sonnet`, `fable`) follow the latest version; full names
(`claude-opus-5-5`…) pin one. Effort is passed as `--effort`. At most two
Claude Code calls run at once.

A few narrow calls run below the chosen effort, because they need less
reasoning: the synthesis and the notes follow-up at most `high`, shortening
over-long texts at `low`. A cap only ever lowers the effort, and with no
effort chosen (Claude Code's default) only the `low` cap is passed. Bylines
name the effort you chose, not the capped one. See [Token use](token-usage.md).

Models are always named with their version ("Opus 5.5", not "opus"). The
model pickers label an alias with the version it resolves to today ("Opus
5.5 · always the latest"): the engine keeps a tiny map in
`<data dir>/models.json` of what each alias last resolved to — updated
whenever a call reports its model — and falls back to the table it shipped
with (Opus 5.5, Sonnet 5.5, Fable 5.1). The running page (with its
**Models** column), the CLI's progress lines and summary ("Written by Opus 5.5
at xhigh · sorted by Opus 5.5"), each answer ("Opus 5.5 · 12s") and the Doctor
page show the model that actually answered.

## What you can see

From the stream the runner reports, for every call:

- **queued** — waiting for a free slot,
- **launching** — the process started, no output yet,
- **started** — Claude Code's session began, with the model it actually
  uses (from the init event; the runner returns it as `servedModel` and the
  story records it per stage),
- **thinking** / **writing** / **using a tool** — with the number of
  characters received,
- **silent** — nothing printed for 45 s; the last stderr lines are included.

The structured answer is streamed as it is written (partial JSON), which is
what drives the live summaries and counted bars.

## Diagnostics logs

Every call writes one small log to `<data dir>/logs/` (the newest 60 are
kept): the command and arguments (the prompt and JSON schema left out), the
time of each event type, the name of the model that answered, silence
periods, stderr, the exit status and the token counts Claude Code reports at
the end (input, read from and written to the prompt cache, output, turns,
its cost estimate). **It never contains your code or Claude's answers.** `himyc doctor` and the
browser's Doctor page summarize the most recent calls: what the call was for
("Sorting the changes", "Writing a step"), when it ran, the model that
answered with its version, when it started answering, how long it took and how
it ended (a call of a run you stopped reads "stopped").

## Login status

The top bar and Doctor ask `claude auth status` (no model call). Logged in
shows a green dot. `loggedIn: false`, no login method, or a non-zero exit
means logged out. An answer that says neither (an empty answer, or no exit
code because the check timed out) is shown neutrally as "(login not
confirmed)", never as a failure: stories may still work.

## Failures

Common failures are recognised and explained: not logged in, usage limit
reached (finished stages are cached — resume later), overloaded, out of
turns, prompt too long, took too long (10 minutes per call, or
`HIMYC_CALL_TIMEOUT_MS`). A call that takes too long says what Claude Code
was doing when the time ran out: it never started, it went quiet, it was
still thinking or writing, or it kept retrying a busy API (Claude Code's
`api_retry` events). Every failure names the call and the model, and links
the call's log. When one call fails, the job stops the calls running beside
it. Cancelling (Stop,
or Ctrl-C in the terminal) stops the `claude` process.
