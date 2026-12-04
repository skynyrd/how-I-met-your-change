<p align="center">
  <img src="apps/web/src/assets/logo.png" alt="How I Met Your Change logo" width="96" height="96">
</p>

<h1 align="center">How I Met Your Change</h1>

<p align="center">
  <strong>Read a commit or pull request as a story, not as a wall of diff.</strong>
</p>

<p align="center">
  <a href="https://github.com/skynyrd/how-I-met-your-change/actions/workflows/ci.yml"><img src="https://github.com/skynyrd/how-I-met-your-change/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022-339933.svg" alt="Node 22 or newer">
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/story-step-dark.webp">
    <img src="docs/images/story-step-light.webp" width="900" alt="A story in the reader: step 3 of 8, “The clone size check before a GitHub clone”, is explained on the left; its diff is on the right, with the first of the step's 10 notes open">
  </picture>
  <br>
  <sub>The story of one of this repository's own commits, <a href="https://github.com/skynyrd/how-I-met-your-change/commit/4d5ef09">4d5ef09</a>.</sub>
</p>

---

You open a pull request with 40 files changed. Where do you start? Which
files matter, and which are lockfiles, renames and generated code? Why was
it done this way?

**How I Met Your Change** turns a Git commit, branch or pull request into a
story you can read from top to bottom:

- **The problem**: what was wrong, and who it affected (with the user flow
  where it failed, when there is one).
- **The solution**: what the developers chose to do.
- **The steps**: the important parts of the change in *teaching order*,
  each one beside its diff, with short notes on the lines that matter.
- **Diagrams**: how the pieces fit together. Each component is grouped
  under the application or service that owns it, and long end-to-end flows
  are drawn as sequence diagrams.
- **Everything else**: lockfiles, generated files, renames, formatting and
  test updates, kept clearly separate so they don't hide the real change.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/story-diagram-dark.webp">
  <img src="docs/images/story-diagram-light.webp" width="900" alt="The Big picture step: a short summary of the change beside a sequence diagram of the user, the reader, the engine, the GitHub source and the GitHub API, grouped under himyc and GitHub">
</picture>

Then you can ask questions about any step or note, and export the story as
a single offline HTML page, as Markdown for a pull request description, or
as JSON.

> [!NOTE]
> This is a tool for *understanding* a change. It is **not** an AI code
> reviewer, and it doesn't grade or approve anything.

## How it works

Everything runs on your machine. The only thing that talks to a model is
**your own Claude Code** (`claude`), with your own login and plan.

```
 make open, then paste a PR link, a folder or a revision
   │
   ▼
 1. Source     read the change with git (local repo or GitHub)
 2. Inventory  parse the diff; give every file, hunk and line an ID
 3. Consent    show exactly what would be sent, and wait for your OK
 4. Pipeline   a few Claude Code calls turn the inventory into a story
 5. Reader     read the story in your browser, beside its diff
```

The model never writes line numbers. It only selects IDs such as
`F3.H2.L14` from the inventory, and the engine checks every ID it gets back.
So each note points at a real line, and each quote is checked against the
real code.

Read more in [How it works](docs/how-it-works.md) and
[The analysis pipeline](docs/pipeline.md).

## Getting started

You need:

- Node.js 22 or newer, [pnpm](https://pnpm.io) 10 and git
- [Claude Code](https://code.claude.com/docs/en/setup), installed and logged
  in (`claude auth login`). Stories use your Claude plan's usage limits.

```sh
git clone https://github.com/skynyrd/how-I-met-your-change.git
cd how-I-met-your-change
make setup   # install, build the reader, check node, git, Claude Code and GitHub access
make open    # open the reader in your browser
```

The check at the end of `make setup` (`make doctor` runs it again) doesn't
call a model, so it uses none of your quota. Run `make` alone to see every
target.

No `make` (on Windows, for example)? Run the same steps with pnpm:
`pnpm install`, `pnpm build:web`, `pnpm himyc doctor`, then `pnpm himyc open`.

## Telling a story

`make open` (or `pnpm himyc open`) starts the reader on your computer and
opens your library of stories in the browser. To tell a new story, do one
of these:

- **Paste** into the box on the home page: a pull request or commit link
  (`https://github.com/owner/repo/pull/123`), the folder of a repository
  (for its latest commit), or a revision or range such as `main...feature`.
  Revisions and ranges are read in the repository named under the box.
  Its **change** link picks another.
- **Browse a repository**: pick a repository, then **A commit**, **A branch**
  or **A range**, and press **Tell the story →**.

The first time you use a repository, you see what would be sent before
anything leaves your computer. While the story is written, the page shows
each stage and what Claude is doing. Every story stays in your library. The
**Settings** in the top bar choose the models and effort, and **Export**
saves a story as an offline page, Markdown or JSON. Press Ctrl-C in the
terminal to stop the reader.

### From the terminal

The reader does all of the above. A few things are also useful from a
terminal:

| Command | What it does |
|---|---|
| `pnpm himyc ls` | List the stories in your library |
| `pnpm himyc export <story> -o story.html` | Export a story (`.html`, `.md` or `.json`) |
| `pnpm himyc usage [story]` | Show the tokens a story used, stage by stage |
| `pnpm himyc settings` | Pick the models and effort, and the folders to watch for exported pages |

See [Using it](docs/using.md) for big changes, settings, the reader,
questions and exporting.

## Privacy and security

- **Nothing is sent before you agree.** Before the first model call for a
  repository, you see what would be sent (files, line counts, which models)
  and what was set aside.
- **Your repository is never the model's working folder.** Claude Code runs
  in an empty temporary folder with only read-only repository tools.
- **Your credentials are never read.** The app runs your own `claude`, which
  uses its own login. GitHub tokens are only taken from `GITHUB_TOKEN`,
  `GH_TOKEN` or `gh auth token`, and only sent to GitHub.
- **The local server is locked down.** It listens on `127.0.0.1` only and
  needs a token for each launch. It also checks the `Host` header and blocks
  cross-site requests.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/consent-dark.webp">
  <img src="docs/images/consent-light.webp" width="560" alt="The preview shown before anything is sent: the change, the model it goes to, the repository, the files and lines included, what the model may read, what is never sent, billing and data policy, with Send and tell the story and Cancel buttons">
</picture>

Details: [Security and privacy](docs/security-and-privacy.md). To report a
vulnerability, see [SECURITY.md](SECURITY.md).

## Project status

This is an early version and is under active development. It works today
with Claude Code. Running with an Anthropic API key is planned but not built
yet. There is no npm package yet, so you run it from a clone.

## Documentation

| Read this | If you want to know |
|---|---|
| [How it works](docs/how-it-works.md) | The whole journey from a commit to the story in your browser |
| [Using it](docs/using.md) | Telling stories, your library, reading, the Diff page, questions, exporting |
| [The analysis pipeline](docs/pipeline.md) | What each stage does, caching and progress |
| [How Claude is run](docs/claude-code.md) | How your Claude Code is driven, locked down and observed |
| [Token use](docs/token-usage.md) | Where a story's tokens go and how to use fewer |
| [Security and privacy](docs/security-and-privacy.md) | What leaves your machine and what is stored |
| [Architecture](docs/architecture.md) | Packages, the story contract, the HTTP API |
| [Troubleshooting](docs/troubleshooting.md) | Stuck stages, missing Claude Code, changes that are too big |
| [Development](docs/development.md) | Checks, tests, the fake `claude`, changing the UI |

## Contributing

Contributions are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).
In short:

```sh
make check       # typecheck, lint, dependency rules and unit tests
make e2e-setup   # once: install Chromium for the browser tests
make e2e         # build the reader, then run Playwright and axe
make dev         # the reader with hot reload against a live engine
```

The tests use a fake `claude`, so you can run them without a Claude plan.

## License

[MIT](LICENSE)
