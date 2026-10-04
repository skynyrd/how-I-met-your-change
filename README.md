# How I Met Your Change

Understand a Git commit or pull request as a **story**: the problem it
solved, the solution the developers chose, the important implementation
concepts in teaching order, how everything fits together — and, clearly
separated, everything else that changed.

It is a change-understanding tool, **not** an AI code reviewer.

> Status: early implementation. **How it works:** [`docs/`](docs/README.md).
> The product definition, architecture and epics are in [`.plan/`](.plan/00-overview.md).

## Development

Requirements: Node ≥ 22, pnpm 10, git.

```sh
pnpm install
pnpm check        # typecheck, lint, dependency rules, tests
pnpm build:web    # build the reader that `himyc` serves
pnpm himyc <PR URL | path | rev>   # tell a story; it opens in your browser
pnpm himyc open   # your library of stories
pnpm e2e          # Playwright + axe (fixture mode and the real engine)
```

Working on the UI: run `pnpm himyc open --dev --port 5174` and `pnpm dev:web`
side by side, then open the link `himyc` prints (Vite proxies `/api`).

`pnpm e2e` needs `pnpm build:web` and Playwright's Chromium (`pnpm --filter @himyc/web exec
playwright install chromium`), or set `CHROMIUM` to a browser binary you
already have.

## How models are run

The MVP uses Anthropic models in one of two ways:

- **Your Claude Code (your Claude plan).** The app spawns *your* installed and
  logged-in `claude` CLI, locked down (no tools besides read-only repository
  tools, isolated working directory). It never reads your credentials.
- **An Anthropic API key** (metered Console billing).

See [`.plan/research/ai-execution.md`](.plan/research/ai-execution.md) for why,
and for the caveats.
