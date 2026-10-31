# Contributing

Thank you for helping! Bug reports, ideas and pull requests are all welcome.

## Before you start

- For a bug, open an issue with the input you used (commit, pull request or
  range), what you expected, and what happened. `pnpm himyc doctor` output
  helps. Please don't paste private code.
- For a larger change, open an issue first so we can agree on the approach.
- For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Setting up

You need Node.js 22 or newer, pnpm 10 and git.

```sh
pnpm install
pnpm check        # typecheck, lint, dependency rules and unit tests
pnpm build:web
pnpm e2e          # Playwright and axe; needs Chromium:
                  # pnpm --filter @himyc/web exec playwright install chromium
```

The tests use a fake `claude`, so you don't need a Claude plan to run them.
[docs/development.md](docs/development.md) explains the commands, the fake
`claude` and how to work on the UI.

## How the project is organised

- [AGENTS.md](AGENTS.md): the package boundaries, the rules for the story
  contract, and the product guardrails. Read it first (it applies to people
  as well as coding agents).
- [`.plan/`](.plan/00-overview.md): the product definition, one file per
  epic with its TODO list, and the decision log
  ([`.plan/decisions.md`](.plan/decisions.md)).
- [docs/architecture.md](docs/architecture.md): packages, the story
  contract, the HTTP API.

## Pull requests

- Keep `pnpm check` green, and add tests for what you change.
- Tick or add TODOs in the epic file your change belongs to, and add a line
  to the decision log for a non-trivial choice.
- If you change a prompt, bump `PROMPT_VERSION` in
  `packages/pipeline/src/prompts.ts`.
- If you change `packages/schema` in a breaking way, bump
  `STORY_SCHEMA_VERSION` and update the fixtures.
- UI changes follow `apps/web/DESIGN.md`.

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
