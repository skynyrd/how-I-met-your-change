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
`claude --version` and `claude auth status`. They never call a model, so they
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

From the browser: `pnpm himyc open` opens your library. Paste a pull request
or commit link, a folder, or a revision or range into the box on the home
page. Local inputs are checked before anything starts: a missing folder, a
folder that isn't a git repository (with a link to browse it) or a revision
that names no commit is explained right under the box, and what you typed
stays there. Bare revisions such as `HEAD~1` or `main...feature` are read in
the repository himyc was started in; the line under the box names it
("Revisions and ranges are read in bolt") with a **change** link to pick
another. GitHub links are checked when the run starts.

Or follow **Browse a repository** (`/new`) and pick:

1. a repository (recently used ones are listed; you can browse folders),
2. **A commit**, **A branch** (everything since it left the default branch) or
   **A range**. Each tab keeps its own pick; a range is read as you type and
   can't be told when both ends are the same commit or one doesn't exist.
   Commits that already have a story say **Told · Open story →**.
3. Once you pick, step 3 and a slim bar at the bottom show your pick, the
   models from [Settings](#settings) (for example `Opus 5.5 · default effort
   for the analysis, writing and sorting`, with a link to change them) and
   **Tell the story →**. There is nothing to choose per story.

### Before anything is sent

The first time a repository is used, a preview says what would leave your
computer: the change (`bolt@85b44e2 · Capture a lunch paid at the counter`),
which models it is sent to with their versions and what each does (`Opus 5.5
for the analysis, writing and sorting`), the
repository, how many files and kilobytes of diff, the size in changed lines,
what else is included (description, commit messages, a README excerpt),
whether the model may read more files, what is never sent (generated, lock,
vendored and binary files), billing and data policy. A range of several
commits is named by its count and its latest subject ("3 commits, up to
“…”").

**Cancel** sends nothing and shows **Not sent**; **Try again** shows the
preview again. After you press **Send and tell the story** you aren't asked
again for that repository. The terminal prints the same preview and asks
`Continue? [y/N]` (`--yes` accepts it).

### Big changes

A change with more than about 8,000 story-relevant lines (mechanical changes
such as lockfiles and formatting don't count) stops before any model reads
it. The preview's **Size** row warns you first. The stop gives the size and
two ways on: **Tell it anyway (takes longer and uses more of your plan)**, or
**Pick a smaller range**. In the terminal, add `--allow-large`.

### A repository that is too big to clone

For a GitHub link, himyc first asks GitHub how big the repository is. Above
1 GB it does not clone it on its own. A dialog asks whether to **clone it
anyway** or to **use a copy on this computer**. For a copy, browse to the
folder where you cloned the repository. himyc finds the change there by its
commit ids (it reads the folder and changes nothing in it), shows the commits
it found, and asks whether to get a story from them. If a commit is missing,
it tells you what to fetch, for example `git fetch origin pull/12/head`. In
the terminal, add `--clone-large`, or give the folder of your copy.

### Settings

The models and effort are chosen once, for every story and every question:
**Settings** in the top bar, or `himyc settings` in a terminal (both edit
`settings.json` in your data directory).

| Group | Default | What it does |
|---|---|---|
| Analysis and writing | Opus, Claude Code's default effort | Investigates, finds the concepts, writes every step |
| Sorting the changes | Same as analysis and writing | Reads every change once and sorts what matters |
| Answering questions | Same as analysis and writing | Answers what you ask about a story |

A group set to "Same as analysis" uses the analysis model and its effort.
Haiku is never used and isn't offered. Changes are saved at once and apply to
the next story or question. A story told again with other models becomes a
new story; the old one stays in your library.

**Explain the tests** (off by default): when it is off, test files are set
aside under *Other changes*. They are never sent to the model or annotated,
and their diff stays one click away in the Diff view. Turn it on to have tests
explained like the rest of the change.

#### Where stories are saved

Every story is a folder (the story, the diff it was told from and your saved
questions) in your **stories folder**: `stories` inside your data directory
until you choose another. Type a full path (`~` is your home folder) or press
**Browse…** to walk your folders, then **Save folder**. The folder is made when
it isn't there yet; one you made yourself is left as it is.

- **The stories saved so far move with it.** Untick *Move the N stories saved
  now* to leave them where they are; they are then no longer in your library
  until you point the setting at their folder again. A story the new folder
  already has stays in the old one: nothing is overwritten.
- **Use the default folder** goes back to `stories` in the data directory and
  takes the stories along (`himyc settings --stories-dir default --no-move`
  leaves them).
- A folder on another disk works (each story is copied, then removed from the
  old folder). Only stories move: the stage cache, the repository clones, the
  logs and `settings.json` stay in the data directory.
- Stories hold code from your changes. A folder that syncs to a cloud service
  syncs that code too, and a folder inside a repository you commit from can
  end up in a commit. [Security and privacy](security-and-privacy.md) says more.
- If the folder goes away (an unplugged disk), the library says "Your stories
  folder can't be used now" instead of looking empty, Settings says "This folder
  can't be used now", `himyc doctor` fails its *Stories folder* check, and a
  story you start stops before any model is called, so no plan usage is lost.

#### Export file names

An exported file is named after the repository and the change
(`shop-pr482-story.html`) until you choose another name. Pick one of these, or
write a pattern of your own; the Settings page shows the file each one makes
for an example pull request. The extension (`.html`, `.md` or `.json`) is
always added.

| Name | A pull request | A commit of a local repository |
|---|---|---|
| Repository, change, “story” (default) | `shop-pr482-story.html` | `bolt-5975565-story.html` |
| Repository, change | `shop-pr482.html` | `bolt-5975565.html` |
| Repository, title | `shop-add-checkout-retries.html` | `bolt-fix-the-retry-loop.html` |
| Repository, change, title | `shop-pr482-add-checkout-retries.html` | `bolt-5975565-fix-the-retry-loop.html` |
| Title | `add-checkout-retries.html` | `fix-the-retry-loop.html` |
| Date, repository, title | `2026-10-04-shop-add-checkout-retries.html` | `2026-10-03-bolt-fix-the-retry-loop.html` |

A pattern of your own is made of these parts, written in curly braces, with
letters, digits, spaces and `-` `_` `.` between them (for example
`{date}_{repo}-{title}`):

| Part | Is | Example |
|---|---|---|
| `{repo}` | the repository, or the folder of a local repository | `shop`, `bolt` |
| `{change}` | `pr482` for a pull request; the short sha of a commit; both ends of a range | `pr482`, `5975565`, `main-feature` |
| `{title}` | the title of the change (a pull request's title, a commit's first line) in lower case, words joined by `-`, cut at 60 characters | `add-checkout-retries` |
| `{date}` | the day the change was made (merged, opened or committed) | `2026-10-04` |

Parts are lower case with no accents or symbols, so the names are safe on every
system. A part with nothing to say (a change with no date) leaves out its
separator too, and a name that comes out empty falls back to the default. Names
stay under 100 characters. Leave the extension out of the pattern. Two stories
get the same name when the pattern doesn't tell them apart (`{repo}` alone): the
browser then numbers the second download, and `himyc export` overwrites the
file.

The name applies everywhere a file is named for you: the Export dialog (which
shows it before anything is written), the download the engine offers, and
`himyc export` without `-o`.

```sh
himyc settings                                   # show them
himyc settings --model opus --effort xhigh       # analysis and writing
himyc settings --sorting-model sonnet            # a cheaper model for sorting
himyc settings --questions-model same            # back to "same as analysis"
himyc settings --explain-tests on                # explain test files too
himyc settings --stories-dir ~/Documents/change-stories   # save stories there; the saved ones move
himyc settings --stories-dir default --no-move   # the default folder again, leaving the stories
himyc settings --export-name "{repo}-{title}"    # shop-add-checkout-retries.html
himyc settings --export-name default             # back to {repo}-{change}-story
himyc settings --watch ~/Downloads               # list the exported pages in a folder
himyc settings --unwatch ~/Downloads             # stop listing them
himyc settings --reset                           # the models back to the defaults
```

`--reset` is for the models: your stories folder, export file names and
watched folders stay as they are.

**Exported pages**: the folders whose offline pages the home page lists (see
[Exported pages](#exported-pages)). **Browse…** walks your folders: it opens in
Downloads, where your browser saves the pages you export, and **Watch** adds
the folder you are in. You can also type a path. Remove a folder with ×.

### Options

| Option | Meaning |
|---|---|
| `--model <name>` | This run only: model for analysis and writing (`opus`, `sonnet`, `fable`, or a full name such as `claude-opus-5-5`); sorting follows it unless Settings say otherwise |
| `--effort <level>` | This run only: effort for analysis and writing: `low`, `medium`, `high`, `xhigh`, `max` |
| `--no-investigation` | Don't let the model read files beyond the diff |
| `--yes` | Accept the egress preview without asking |
| `--allow-large` | Tell a change above the size limit (> 8,000 relevant lines) anyway |
| `--clone-large` | Clone a GitHub repository over 1 GB (otherwise: use a local copy of it) |
| `--no-open` | Don't open the browser; print the reader's address |
| `--port <n>` | Serve the reader on this port |
| `--json`, `--out <file>` | Print the story JSON / also write `{story, bundle}` to a file |

Other commands: `himyc settings` shows or changes the models, the stories
folder and the export file names (see [Settings](#settings)), `himyc ls` lists your stories (id, date, repository, change,
models, status, headline), `himyc open` opens the library, `himyc doctor`
checks your setup and shows the most recent Claude Code calls, `himyc usage`
shows the tokens each model call of a story used (the latest story, or give
the start of its id; see [Token use](token-usage.md)), `himyc export` writes a
story to a file (see [Exporting](#exporting)).

When a story is done, the terminal summary ends with the number of model
calls, Claude Code's cost estimate, a line such as "Model use: 132k tokens in
(15% read from cache) · 4.4k out", and the models that wrote it.

## While it runs

The progress page lists the stages, each with a mark: ✓ done, a short bar for
the stage running now, ○ still to come. It says what Claude is doing at that
moment ("src/api/pagination.ts: “Rounds the page count up”", "The problem:
“…”", "Opus 5.5 is thinking · 14s") and which model is working on each stage
("with Opus 5.5"). If Claude Code prints nothing for 45 seconds you'll see
**Claude Code is quiet** (see [troubleshooting](troubleshooting.md)).

On a wide screen, a **Models** column sits beside the progress:

- **Chosen for this story**: the model and effort for the analysis and writing, and for sorting the changes, named with their version ("Opus 5.5 · xhigh effort"). "Claude Code's default effort" means no effort was chosen.
- **Working now**: every call answering at this moment, with its model, its effort, what it is for ("Sorting the changes, batch 2"), what it is doing (thinking, writing, reading the repository, quiet) and for how long. If Anthropic's API is busy, it says how many times Claude Code retried.
- **Calls so far**: each finished call with its model, effort and duration, or "from the stage cache".

On a narrow screen the column comes after the stages.

**Stop** sits next to the overall bar. A stopped run says **Stopped by you**
and keeps the stages that finished; **Try again** starts a new run that picks
up from them. Every ending has **Try again** and **← Your stories**; a problem
with the change itself (a revision that doesn't exist, say) also offers
**Browse a repository**. A run started in a terminal is tried again there. A
run from an earlier launch of himyc says so and points to your library.

The top bar shows **Claude Code** with a green dot when it is logged in, and a
grey dot with "(login not confirmed)" when Claude Code doesn't say. **Reader
link expired** means the page's link is from an earlier launch of himyc: run
`pnpm himyc open` for a fresh one.

## Your library

Every story you tell is kept, and `himyc open` shows them on the home page as
cards: stories being told first (they turn into the finished story on their
own; open one to follow along), then finished stories and failed runs, newest
first. When a change is told again, the newer run replaces an older failed or
waiting card. Going back to the library returns to where you were. It looks
for stories started elsewhere (another tab, a terminal) when you come back to
the page.

A card shows the headline, the repository (`owner/repo`, or the folder name
of a local repository; hover it for the full path, and two folders of the same
name are told apart by their parent folder, `work/catalog-api`), the change
(`PR #123`, `commit 5975565`, `branch feature`, `main..topic`), its status
(**Partial** and **Failed** stand out), the models that wrote it with their
versions (`Opus 5.5`; hover for effort and how many calls each
made), and the number of files, steps and warnings. Click anywhere on a card
to open it.

A run that failed saved no story: its card has **Dismiss**, which removes the
card and deletes nothing. A change stopped for its size reads "A big change in
bolt waits for your OK" and is marked **Waiting for your OK**: open it to tell
it anyway or pick a smaller range, or dismiss it.

With five or more stories you can filter by repository and by words in the
headline; the filters are kept in the address. **Delete** (on hover, or
keyboard focus) removes a story and its saved questions after you confirm.

### Exported pages

Below your stories, **Exported pages** lists the offline pages in the
folders you watch: the ones you exported and the ones people sent you. Each
card shows the repository, the change, the headline, the file name and size,
when it was exported and in which folder. Click a card to open the page in
your default browser, as the file itself (like a double-click on it): it
reads with its own reader, so a page from an older or newer himyc opens just
as it was exported. Nothing is copied into your library. When the same story
is in your library too, the card says **In your library**.

Choose the folders on the Settings page (or `himyc settings --watch
<folder>`). While none is watched, the section offers **Watch Downloads**,
where browsers save the pages you export. Only the `.html` files directly in
a watched folder are read, not its subfolders; a folder that was moved or
deleted is named in a warning and stays watched until you remove it.

## Reading a story

### Steps and your place

- The **outline** on the left lists the steps: The problem, The solution,
  one step per concept, Big picture, Other changes. Each shows its number,
  its whole title and how many notes it has. Click any step; the current one
  is highlighted. Below 1400 px wide (where a sidebar would leave the code too
  narrow) the outline becomes a row of steps above the story.
- The header above names the repository and the change, the date, the author
  and the files, then the headline, with **Export** on the right.
- Your place is kept. The address names the step and the note
  (`…#c-C1/7`), so a reload or a shared link opens that note, and a link to
  another note of the same step opens it in view. This browser tab also
  remembers it, so the Diff page (`d`), Back and the top bar's **Story** link
  bring you back to the same note, and so does resizing the window between one
  column and two panes.
- **→ / ←** walk the notes, then the steps. Closing a note (Esc or ×) keeps
  your place: → opens the next note, ← the same one again. If you scrolled the
  code away from the last note, → and ← open a note you can see; if you
  scrolled up to read the explanation, they go on from where you were.

### Two panes

The story uses the whole window. On a wide screen (from about 1100 px wide
and 560 px tall) a step is two panes that scroll on their own: the
explanation on the left, the code on the right; the window itself doesn't
scroll. Drag the divider between them to give either side more room, or focus
it and use ← / → (Shift for bigger steps, Home / End for the limits);
double-click resets it. The width is remembered in this browser and is the
same for every step. On a very large step the divider moves alone while you
drag and the panes follow when you let go. Steps without code (the problem,
the solution) keep a reading width in the middle.

Narrower screens show one column. On a phone the code comes right after the
explanation, the list of notes is folded ("58 notes in this step"), and long
names and paths wrap without widening the page.

### Diff blocks

Code steps show the change as diff blocks. The switch at the top of the
code pane reads **Auto · Split · Unified**, and your choice is remembered.
Auto decides per file: a file is shown before | after side by side when its
lines fit, and in one column when they are long (its header then says
"unified · long lines"). New and deleted files, and blocks that only add or
only remove lines, are always one column ("new file", "deleted", "added
lines", "removed lines"). Split still falls back to one column when a side
would be too narrow to read ("unified · narrow").

Each file is a card. Its header shows the file name (its folders, cut from
the left when long), the hunk, the +/− counts and an **Open in Diff** button
(↗); side-by-side blocks add a Before | After row. Further hunks of the same
file follow in the same card with a slim header that says how many lines lie
between them ("⋯ 18 unchanged lines"). **Files (14)** above the code lists
every file of the step with its +/− counts and note numbers; choose one to go
to its first note.

Indentation every line of a block shares is hidden ("indent −12" in the
block's header). Long lines wrap at a dot, bracket or comma where they can,
start on their first row beside their indentation, and continue two columns
further in. On a phone indentation is drawn at half its width and the line
numbers are slimmer.

### Notes

Numbered markers (small accent badges) sit on the lines the notes explain,
next to the line's +/− sign. They are numbered top to bottom (a removed line
before the line replacing it), so **Next note** walks down the page. The open
note appears as a callout card right under its line, and the code below moves
down so nothing is covered; the line keeps its added or removed tint and gets an accent bar. In
side-by-side view the note spans both sides, with a small tick under the side
it belongs to. It has ↑ Previous / Next ↓, × and **Ask about this note**.

Every changed block has at least one note. Where the model wrote none, the
block shows its change's one-line summary, with a hollow marker labelled
**Summary of this change**; without a summary it says what changed ("Not
summarised: +4 −2 lines in `OrderService.kt`").

The notes are also listed in the explanation pane, grouped by file (each named
by the shortest part of its path that tells it apart). On a wide screen the
list scrolls on its own under "Notes · 7 of 58" and follows the walkthrough;
at its end the wheel goes on to the explanation below it.

### The rest of a step

- References in the text (`service.ts:7–11`) open the matching note or scroll
  the code to those lines; hovering one marks its lines. ⌘/Ctrl-click opens
  the Diff page at those lines.
- Evidence markers (small icons for observed, inferred and uncertain, named
  in their tooltip) open what a claim is based on.
- **Big picture** has a flow diagram and the seven answers as cards, with a
  "Check yourself" mode that hides them until you reveal each one.
- Diagrams say where each component runs: the components of one
  application, service or library sit inside a dashed region with its name, and hovering a component names it
  too. A flow that crosses applications with calls and replies in order is a
  sequence diagram: the participants side by side, grouped by
  application, each with a lifeline, and the messages numbered from top to
  bottom (a solid arrow is a call, a dashed one an event, a dotted one a
  reply with data, a loop a step inside one participant). Short flows stay
  flow diagrams. Screen readers hear the applications first, then the
  messages in order.
- **Other changes** lists everything set aside as cards with a category
  (Dependencies, Lockfile, Generated…) and the reason; every one expands to
  its diff.
- A story that could only be partly written says so under the headline
  ("Parts of this story could not be written."); its warnings fold into one
  line ("2 notes about this story") you can open.
- The end of the explanation pane says which models wrote the story, with
  versions and effort ("Written by Opus 5.5 (xhigh) · sorted by Opus 5.5").

### Keyboard and screen readers

Tab reaches the open note's marker, the notes list (one stop; ↑ / ↓ move
inside it) and the pager. **Skip to the walkthrough controls** jumps straight
to the pager. Moving to another step puts the focus on its title, and closing
a note puts it back on the note's marker. Screen readers hear one short line
per move ("Note 3 of 58, RewardReservationService.kt: …", "Step 4 of 5: Big
picture"). **Keyboard shortcuts on/off**, at the end of the explanation,
turns the single-key shortcuts off (for example, for speech input).

| Key | Action |
|---|---|
| → / ← (or j / k) | Next / previous note, then step |
| ] / [ | Next / previous step |
| Esc | Close the note |
| d | Switch between the story and the Diff page (back to the same note) |
| ↑ / ↓, Home / End in the notes list | Move between notes |

### The Diff page

**Diff** in the top bar (or `d`) shows the whole change the familiar way, file
by file, connected to the story. **← Back to the story** (or `d` again)
returns to the note you were on.

- The file list on the left shows each file's name, its folder, the story
  step it belongs to (a small badge) and its +/− counts. **All · Story ·
  Other** above it filters both the list and the page. On a phone the list
  folds away behind "11 changed files".
- Every file is a card with a sticky header: fold it with the chevron; it
  shows the path, new or deleted, the counts and its step ("Step 4 · …"),
  which goes back to the story.
- The **Wrap lines** switch is on below 1600 px wide and remembered. Wrapped,
  a hunk's shared indentation is hidden ("indent −4") and long lines wrap
  under their own indentation (at half width on a phone); unwrapped, they
  scroll sideways.
- Files set aside start folded, with a gray "Other · lockfile" badge and
  their reason.
- A reference followed with ⌘/Ctrl-click, or **Open in Diff** on a block,
  lands on its lines, highlighted.

## Asking questions

Under every step there's **Ask about this step**; every note's **Ask about
this note** opens a small box right under the note. Type and press Enter.
The model that answers is the questions model from [Settings](#settings); the
box names it and links there. The answer streams in with the model and its
version, the time it took and any files Claude read ("Opus 5.5 · 4s · read
README.md"). Answers about a note stay under it, and its row in the notes list
counts them ("· 1 answer"). Follow-up questions on the same step see the
earlier ones. Questions work for stories `himyc` told (the built-in example
stories can't be asked about).

## Exporting

The **Export** button sits at the right of the story's header. Its menu
offers three formats, each with a line on what it is for. Each format first
shows a dialog with what the file will contain (the repository, the change,
how many files and lines of code, whether saved questions are included),
because anyone with the file can read that code. Nothing is written until you press Export;
then "Downloading bolt-85b44e2-story.html (1.2 MB)" shows under the button for
a few seconds.

| Format | What you get |
|---|---|
| **Offline page** (`.html`) | One self-contained file a teammate opens in any browser, from disk, without the app or a network: the outline of steps, the diff blocks with their notes, the big picture, other changes, the Diff page and your saved questions (read-only), in the scheme on your screen. Highlighting, diagram layouts and the fonts are inside the file; it loads nothing from anywhere. It names the repository by its folder only, and leaves out the authors' emails and cost estimates. |
| **Markdown** (`.md`) | The story as a pull request description: the headline, "In short" (the seven answers), the problem and the solution, each step with its code folded under "The code: N changes in M files" and its notes under the code they explain (fenced `diff` blocks), diagrams as Mermaid, other changes as a table, saved questions and the models that wrote it. The dialog measures it first ("58,416 characters · fits a pull request description"). To stay under GitHub's 65,536 characters a big change is told with less code, step by step: shorter snippets, then only the lines the notes point at, then only the notes with their `path:line`, without code, then the first notes of each step ("…and 40 more notes"). Its last lines say whether it fits; when even that is too long they say how long it is. Needs the local engine (stories `himyc` told; the built-in examples can't). |
| **Story data** (`.json`) | `{story, bundle}`, the same as `himyc <input> --out`, for tools or to open again with himyc. Saved questions are not included; it does carry what the other formats leave out: the repository's path on this computer, the authors' emails and cost estimates. |

Files are named as you chose in [Settings](#export-file-names). Out of the box
that is the repository and the commit, e.g. `bolt-5975565-story.html`, also
when the story was told for `HEAD` or a branch. The dialog shows the name
under **File** before anything is written.

### The offline page

Where the Export button is, an exported page says **Offline copy · exported
Oct 4, 2026** (on a phone just "Offline copy"). Click it, tap it or press
Enter on it for a small note: when the file was exported, which models wrote
the story (the writing models first, then the one that sorted the changes, as
in the Markdown), that it is read-only, and that anyone with the file can read
the code in it. Escape or a click elsewhere closes it.

The page fills the window like the app. Its Diff page is a step in the
browser's history: Back returns to the story at the step you were on, Forward
to the Diff page again. It opens in the scheme it was exported in and offers
System, Light and Dark like the app; the choice is kept for that story when
you open the file again.

### From a terminal

```sh
himyc export 2faa --format md                     # a story id from `himyc ls`, or its first characters
himyc export story.json -o page.html              # a --out file, or an exported page
himyc export 2faa -o story.md --yes               # don't ask before writing
```

`himyc export` prints the same summary as the dialog (for Markdown with its
length) and asks before writing when the terminal is interactive; `--yes`
skips the question. Without `-o` the file is named as Settings say (see
[Export file names](#export-file-names)) and written in the current folder. It
warns when the `-o` name ends in another format's extension. Its offline pages
embed the fonts (Inter and JetBrains Mono) but show code without syntax
highlighting and lay diagrams out more simply; the reader's Export menu
includes both.

## Light and dark

The theme button in the top bar (a sun, a moon or a monitor) offers **System**
(follows your computer), **Light** and **Dark**. Both use Inter for text and
JetBrains Mono for code, and every color keeps WCAG AA contrast (4.5:1 for
text, 3:1 for focus rings and note markers). The choice is kept in this
browser.

## Where things are kept

Your data directory (shown by `himyc doctor`):

| OS | Location |
|---|---|
| Linux | `$XDG_DATA_HOME/how-i-met-your-change` (default `~/.local/share/how-i-met-your-change`) |
| macOS | `~/Library/Application Support/how-i-met-your-change` |
| Windows | `%APPDATA%\how-i-met-your-change` |

Set `HIMYC_DATA_DIR` to use another folder. See
[security and privacy](security-and-privacy.md) for what's in it.

The stories live in `stories` inside it, unless you chose another folder under
[Where stories are saved](#where-stories-are-saved) (`himyc doctor` and
`himyc settings` print the folder in use).
