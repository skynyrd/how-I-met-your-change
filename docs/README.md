# Documentation

How I Met Your Change turns a Git commit, branch or pull request into a
**story**: the problem it solved, the solution the developers chose, the
important pieces of the change in teaching order, how they fit together —
and, clearly separated, everything else that changed. It is a tool for
*understanding* a change, not an AI code reviewer.

| Read this | If you want to know |
|---|---|
| [How it works](how-it-works.md) | The whole journey from "here is a commit" to the story in your browser |
| [Using it](using.md) | Installing, telling a story (big changes, the consent preview), your library, reading a story, the Diff page, asking questions, exporting, light and dark |
| [The analysis pipeline](pipeline.md) | What each stage does, why the model never invents line numbers, caching, progress |
| [How Claude is run](claude-code.md) | How your own Claude Code is driven, locked down and observed |
| [Token use](token-usage.md) | Where a story's tokens go, what the engine does to use fewer, `himyc usage`, and the options that trade quality for tokens |
| [Security and privacy](security-and-privacy.md) | What leaves your machine, consent, the local server's protections, what is stored |
| [Architecture](architecture.md) | Packages, the story contract, the reader, the HTTP API, a job's life |
| [Troubleshooting](troubleshooting.md) | A stage seems stuck, Claude Code isn't found, a change is too big, a reader link expired, a story looks wrong |
| [Development](development.md) | Running checks and tests, the fake `claude`, the UI's component system |

The product plan, epics and the decision log live in [`.plan/`](../.plan/00-overview.md).
