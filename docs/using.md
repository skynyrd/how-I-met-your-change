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
- The story uses the whole window. On a wide screen (from about 1100 px) a
  step is two panes that **scroll on their own**: the explanation on the left,
  the code on the right. Drag the divider between them — or focus it and use
  ← / → (Shift for bigger steps, Home / End for the limits) — to give either
  side more room; double-click resets it. The width is remembered in this
  browser. On a very large step the divider moves alone while you drag and
  the panes follow when you let go. Narrower screens show one scrolling
  column.
- Code steps show **diff blocks**: before on the left, after on the right, or
  **Unified** (one column, deletions above additions) — switch at the top of
  the code pane; the choice is remembered. Without a choice, narrow code panes
  and phones get the unified view.
- Indentation every line of a block shares is hidden ("indent −12" in the
  block's header), and long lines wrap at a dot, bracket or comma where they
  can, with continuation lines indented under their line.
- Numbered markers sit on the lines the notes explain, numbered top to bottom
  (a removed line before the line replacing it), so **Next note** walks down
  the page. Opening a step brings its first note into view in the code pane. The open note appears as a row right
  under its line (the code below moves down, nothing is covered), with
  ↑ Previous / Next ↓ and **Ask about this note**. Every changed block has at
  least one note: where the model wrote none, the block shows its change's
  one-line summary — a hollow marker labelled **Summary of this change**.
  The notes are also listed in the explanation pane, grouped by file.
- References in the text (`service.ts:7–11`) open the matching note or scroll
  the code to those lines; hovering one marks its lines. ⌘/Ctrl-click opens
  the Diff view at those lines.
- Evidence markers (● observed, ○ inferred, ◌ uncertain) open what a claim is
  based on.
- **Big picture** has a flow diagram and seven answers, with a
  "Check yourself" mode that hides them until you reveal each one.
- **Other changes** lists everything set aside, with the reason; every row
  expands to its diff.
- A story that could only be partly written says so under the headline; its
  warnings fold into one line ("N notes about this story") you can open.
- The end of the explanation pane says which models wrote the story, with
  versions and effort ("Written by Opus 5.5 (xhigh) · sorted by Haiku 4.5").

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

## Exporting

**Export** sits at the right end of the story's dateline row (repository ·
change · date · author · files). It writes the story to a file. Each format
first shows what the file will contain — the repository, the change, how many
files and lines of code, whether saved questions are included — because anyone
with the file can read that code. Nothing is written until you press Export;
then "Downloading bovi-85b44e2-story.html (1.2 MB)" shows under the button for
a few seconds.

| Format | What you get |
|---|---|
| **Offline page** (`.html`) | One self-contained file a teammate opens in any browser, from disk, without the app or a network: the stepper, the diff blocks with their notes, the big picture, other changes, Diff mode and your saved questions (read-only), in the theme on your screen. Highlighting, diagram layouts and the theme's fonts are inside the file; it loads nothing from anywhere. It names the repository by its folder only, and leaves out the authors' emails and cost estimates. |
| **Markdown** (`.md`) | The story as a pull request description: the headline, "In short" (the seven answers), the problem and the solution, each step with its code folded under "The code: N changes in M files" and its notes under the code they explain (fenced `diff` blocks), diagrams as Mermaid, other changes as a table, saved questions and the models that wrote it. The dialog measures it first ("58,416 characters · fits a pull request description"). To stay under GitHub's 65,536 characters a big change is told with less code, step by step: shorter snippets, then only the lines the notes point at, then the notes as `path:line — note` without code, then the first notes of each step ("…and 40 more notes"). Its last lines say whether it fits; when even that is too long they say how long it is. Needs the local engine (stories `himyc` told; the built-in examples can't). |
| **Story data** (`.json`) | `{story, bundle}`, the same as `himyc <input> --out` — for tools, or to open again with himyc. Saved questions are not included; it does carry what the other formats leave out: the repository's path on this computer, the authors' emails and cost estimates. |

Files are named after the repository and the commit, e.g.
`bovi-5975565-story.html` — also when the story was told for `HEAD` or a
branch.

### The offline page

Where the Export button is, an exported page says **Offline copy · exported
Oct 4, 2026** (on a phone just "Offline copy"). Click or tap it — or press
Enter on it — for a small note: when the file was exported, which models wrote
the story (the writing models first, then the one that sorted the changes, as
in the Markdown), that it is read-only, and that anyone with the file can read
the code in it. Escape or a click elsewhere closes it.

The page fills the window like the app. Diff mode is a step in the browser's
history: Back returns to the story at the step you were on, Forward to Diff
mode again. Its Theme menu offers only the themes set in the fonts inside the
file (a page exported in Paper offers Auto, Paper and Ink); the choice is kept
for that story when you open the file again.

### From a terminal

```sh
himyc export 2faa --format md                     # a story id from `himyc ls`, or its first characters
himyc export story.json -o page.html              # a --out file, or an exported page
himyc export 2faa -o story.md --yes               # don't ask before writing
```

`himyc export` prints the same summary as the dialog (for Markdown with its
length) and asks before writing when the terminal is interactive; `--yes`
skips the question. It warns when the `-o` name ends in another format's
extension. Its offline pages embed the house fonts (Paper and Ink) but show
code without syntax highlighting and lay diagrams out more simply; the reader's
Export menu includes both.

## Themes

The **Theme** menu in the top bar offers 15 themes — Paper and Ink (the
house day and night themes), Solarized Light and Dark, Dracula, Nord, Gruvbox,
Monokai, One Dark, GitHub Light, Tokyo Night, Catppuccin Latte and Mocha,
Rosé Pine and Ayu Light. Each has its own colors and its own serif, sans and
monospace fonts. **Auto** follows your system between Paper and Ink. Colors
are adjusted where needed so every theme stays readable (WCAG AA), and focus
rings and note markers keep 3:1 against what they sit on.

Each entry shows its theme's colors; hover or move to it to see its fonts (the
menu loads no fonts until then). From the keyboard: ↑ ↓ (and ← → between the
two columns on a wide window), Home and End, or type a theme's name; Enter or
Space chooses it, Escape closes the menu. While the menu is open its keys
don't reach the story behind it. The new theme appears once its fonts are
loaded (at most a moment), so the page is laid out once.

## Where things are kept

Your data directory (shown by `himyc doctor`):

| OS | Location |
|---|---|
| Linux | `$XDG_DATA_HOME/how-i-met-your-change` (default `~/.local/share/how-i-met-your-change`) |
| macOS | `~/Library/Application Support/how-i-met-your-change` |
| Windows | `%APPDATA%\how-i-met-your-change` |

Set `HIMYC_DATA_DIR` to use another folder. See
[security and privacy](security-and-privacy.md) for what's in it.
