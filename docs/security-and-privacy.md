# Security and privacy

## What leaves your machine

Only the model calls, made by your own Claude Code, send anything. They go to
Anthropic, under your Claude account and its privacy settings, and contain:

- the diff of the units that matter (never lockfiles, generated or vendored
  files, minified files or binaries),
- the change's title, description, commit messages and linked issues,
- a README excerpt,
- files the model chooses to read during investigation or when answering a
  question (read-only, budgeted, and listed afterwards).

Before the first call for a repository you see an egress preview of
exactly this and must accept it (`--yes` accepts in scripts). Questions use
the same acceptance; a story whose repository was never accepted can't be
asked about.

GitHub is contacted only for GitHub sources (API metadata and a git fetch).
Fonts and the reader are served locally; nothing is loaded from the internet
in the browser.

## Credentials

- Claude: never read, stored or forwarded. The engine runs `claude`, which uses
  its own login.
- GitHub: read from `GITHUB_TOKEN`/`GH_TOKEN` or `gh auth token` at the moment
  it's needed, passed per git command as a header, never written to git config
  or remotes, and redacted from errors and logs. It is not passed to `claude`.

## The local server

`himyc` serves the reader and its API on 127.0.0.1 only, on a random port.

- **Per-launch token.** Every `/api` request needs a bearer token generated at
  launch. The browser receives it in the URL fragment of the link `himyc`
  opens (fragments are never sent to a server), keeps it in this tab's session
  storage so reloads work, and removes it from the address bar. Live progress
  and answers are read with `fetch` so the token travels in a header, never in
  a URL.
- **DNS rebinding.** The `Host` header must be `127.0.0.1:<port>` or
  `localhost:<port>`.
- **Cross-site requests.** A browser `Origin` must be the reader's own;
  `Sec-Fetch-Site: cross-site` is refused. There are no CORS allowances.
- **Headers.** A strict Content-Security-Policy (scripts from the reader only,
  no inline scripts, no framing, no remote connections), `nosniff`,
  `no-referrer`.
- **Input checks.** Story IDs are validated before touching the file system;
  revisions that look like git options (`--output=…`) are refused; request
  bodies are schema-validated.
- **Opening exported pages.** The home page asks the engine to open a page
  by the id it was listed with, never by a path. The engine opens it only
  when the file is still a page himyc exported, in a folder you watch, and
  hands it to the system's default app (`open`, `xdg-open`, `explorer.exe`;
  no shell), so it runs as a local file. The engine never serves such a
  page itself: from the reader's address it could read the tab's token.
- **Rendering.** Model output is never inserted as HTML: story text is parsed
  into a small rich-text AST and answers into a safe Markdown subset, both
  rendered as React elements.

## Running git and Claude Code

- git runs with repository hooks and `core.fsmonitor` disabled and without
  checking anything out into your working tree; the local source is
  read-only. (The browser can make the engine run git in any folder you type,
  so a repository's own configuration never gets to run a program.)
- Claude Code runs in an empty temporary directory, with no built-in tools, a
  replaced system prompt, an environment allowlist, and a startup check that
  kills the call if anything unexpected was loaded. See
  [How Claude is run](claude-code.md).

## What is stored

In your data directory (private permissions) and in your stories folder,
which is `stories` inside the data directory unless you chose another in
Settings:

| Path | Contents |
|---|---|
| `<stories folder>/<id>/story.json`, `bundle.json` | the story and the diff it was made from |
| `<stories folder>/<id>/questions.json` | your questions and Claude's answers |
| `<stories folder>/index.json` | one card per story, for the library |
| `stages/` | cached stage results (they contain story text and IDs) |
| `repos/` | blobless clones of GitHub repositories |
| `logs/` | one diagnostics log per Claude Code call: timings, event types, stderr; no code, no answers |
| `settings.json` | consent per repository, recently used repositories, models, where stories are saved, the export file names, the folders whose exported pages are listed |
| `pages-index.json` | for each `.html` file in those folders: its size and date, and the headline, repository and change when it is a page from himyc |

Delete a story's folder (or the whole data directory) to remove it, or use
**Delete** on its card in the library.

**A stories folder you choose is yours to protect.** himyc makes the folder
private (owner only) when it makes it, and leaves one that was already there as
it is. The stories hold the changed code, so a folder that syncs to a cloud
service sends that code there, and a folder inside a repository you commit from
can end up in a commit. himyc writes only story folders and `index.json` into
it, and deletes only a story's own folder (one that holds a `story.json`, named
by the story's id). The folder is set through the same token-protected local API
as every other setting.

## Exported files

An exported file carries code from the change, so the Export dialog says what
it contains before anything is written. The offline page and the Markdown name
the repository by its folder only and leave out the authors' emails, cost and
token counts; the offline page makes no network requests. The story data
(JSON) keeps everything, including the repository's path on this computer and
the authors' emails, and its dialog says so.

Exported pages in the folders you watch (Settings → Exported pages) are
listed on the home page. himyc reads only the folders you add, only the
`.html` files directly in them, and the first 4 KB of each before reading
more; it never changes or moves them.
