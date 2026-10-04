# Using it

## Requirements

- Node.js 22 or newer, pnpm 10, git
- [Claude Code](https://code.claude.com/docs/en/setup), installed and logged in
  (`claude auth login`). Stories use your Claude plan's usage limits.

## Setup

```sh
pnpm install
pnpm build:web     # builds the reader (himyc also rebuilds it when it's out of date)
pnpm himyc doctor  # checks node, git, Claude Code and GitHub access
```

`himyc doctor` (and the **Doctor** page in the browser) only run
`claude --version` and `claude auth status` — they never call a model, so they
cost no quota.

## Telling a story

From a terminal:

```sh
pnpm himyc https://github.com/owner/repo/pull/123
pnpm himyc owner/repo#123
pnpm himyc .                     # the latest commit of the repo you're in
pnpm himyc HEAD~1
pnpm himyc main...feature        # a branch, from its merge base (like a PR)
pnpm himyc ~/code/app@a1b2c3
```

In an interactive terminal, `himyc` starts the local reader, opens your
browser on the story, and narrates progress in the terminal at the same time.
When the story is done it prints a summary and keeps the reader running until
you press Ctrl-C. In a script, a pipe or with `--json`, it prints the story and
exits instead.

From the browser: `pnpm himyc open` opens your library. Paste a link or path
into the box on the home page, or follow **Browse a repository** to pick:

1. a repository (recently used ones are listed; you can browse folders),
2. a commit, a branch (everything since it left the default branch), or a range,
3. the models and effort, then **Tell the story**.

### Options

| Option | Meaning |
|---|---|
| `--model <name>` | Model for analysis and writing (`opus`, `sonnet`, `fable`, or a full name such as `claude-opus-5-5`) |
| `--effort <level>` | Effort for analysis and writing: `low`, `medium`, `high`, `xhigh`, `max` |
| `--light-model`, `--light-effort` | The same for sorting the changes (default: `haiku`) |
| `--no-investigation` | Don't let the model read files beyond the diff |
| `--yes` | Accept the egress preview without asking |
| `--allow-large` | Continue when the change is very large (> 8,000 relevant lines) |
| `--no-open` | Don't open the browser; print the reader's address |
| `--port <n>` | Serve the reader on this port |
| `--json`, `--out <file>` | Print the story JSON / also write `{story, bundle}` to a file |

Other commands: `himyc ls` lists your stories, `himyc open` opens the library,
`himyc doctor` checks your setup and shows the most recent Claude Code calls.

## While it runs

The progress page shows every stage with a bar and what Claude is doing at
that moment ("src/api/pagination.ts — “Rounds the page count up”",
"The problem: “…”", "Claude is thinking · 14s"). If Claude Code prints
nothing for 45 seconds you'll see **Claude Code is quiet** with its last error
lines — see [troubleshooting](troubleshooting.md). **Stop** cancels the run;
finished stages stay cached.

## Your library

Every story you tell is kept, and `himyc open` shows them on the home page as
cards, newest first, with stories still being told on top (their cards turn
into the finished story on their own; open one to follow along). A run that
fails part-way stays listed as **Failed** until you stop the reader; open it
to see why.

A card shows the headline, the repository (`owner/repo`, or the folder name
of a local repository — hover it for the full path), the change (`PR #123`,
`commit 5975565`, `branch feature`, `main..topic`), its status (**Partial**
and **Failed** stand out), the models that wrote it with their versions
(`Opus 5.5 · Haiku 4.5`; hover for effort and how many calls each made), and
the number of files, steps and warnings. Click anywhere on a card to open it.

With five or more stories you can filter by repository and by words in the
headline; the filter is kept in the address. **Delete** (on hover, or
keyboard focus) removes a story and its saved questions after you confirm.
`himyc ls` lists the same library in the terminal.

## Reading a story

- The **stepper** at the top: The problem, The solution, one step per
  concept, Big picture, Other changes. Click any step.
- Code steps show **diff blocks**: before on the left, after on the right
  (stacked on narrow screens). Numbered markers sit on the lines the notes
  explain; the active note opens as a tooltip. The notes are also listed next
  to the code.
- References in the text (`service.ts:7–11`) open the matching note, or —
  with ⌘/Ctrl-click — the Diff view at those lines.
- Evidence markers (● observed, ○ inferred, ◌ uncertain) open what a claim is
  based on.
- **Big picture** has a flow diagram and seven answers, with a
  "Check yourself" mode that hides them until you reveal each one.
- **Other changes** lists everything set aside, with the reason; every row
  expands to its diff.

| Key | Action |
|---|---|
| → / ← (or j / k) | Next / previous note, then step |
| ] / [ | Next / previous step |
| Esc | Close the note |
| d | Switch between Story and Diff |

## Asking questions

Under every step there's **Ask about this step**; every note's tooltip has
**Ask about this note**. Pick the model and effort next to the box (default:
Sonnet; your choice is remembered in this browser), type, press Enter.
The answer streams in under the step with the model, the time it took and any
files Claude read. Follow-up questions on the same step see the earlier ones.
Questions work for stories `himyc` told (the built-in example stories can't
be asked about).

## Themes

The **Theme** menu in the top bar offers 15 themes — Paper and Ink (the
house day and night themes), Solarized Light and Dark, Dracula, Nord, Gruvbox,
Monokai, One Dark, GitHub Light, Tokyo Night, Catppuccin Latte and Mocha,
Rosé Pine and Ayu Light. Each has its own colors and its own serif, sans and
monospace fonts. **Auto** follows your system between Paper and Ink. Colors
are adjusted where needed so every theme stays readable (WCAG AA).

## Where things are kept

Your data directory (shown by `himyc doctor`):

| OS | Location |
|---|---|
| Linux | `$XDG_DATA_HOME/how-i-met-your-change` (default `~/.local/share/how-i-met-your-change`) |
| macOS | `~/Library/Application Support/how-i-met-your-change` |
| Windows | `%APPDATA%\how-i-met-your-change` |

Set `HIMYC_DATA_DIR` to use another folder. See
[security and privacy](security-and-privacy.md) for what's in it.
