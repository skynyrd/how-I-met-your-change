# Agent guide — How I Met Your Change

This repository is built epic by epic by different coding agents. Read this
file first, then `.plan/00-overview.md`.

## Picking up work
1. Choose one epic (or a bounded TODO group) from `.plan/`. Read
   `00-overview.md`, `01-product-definition.md`, `03-change-story-model.md`,
   your epic, and every epic it lists under **Dependencies**.
2. Check `.plan/decisions.md`. If a decision you need is 🟡 OPEN, implement
   the recommended option behind an interface or stop and ask — never
   silently pick.
3. Tick checkboxes in your epic file in the same commit as the work. Add newly
   discovered TODOs instead of doing unplanned work silently.
4. Record non-trivial technical choices in the decision log in
   `.plan/decisions.md` (date + one line of rationale).

## Package boundaries (enforced by `pnpm deps:check`)
```
schema      ← everyone (leaf)
inventory   → schema
sources     → schema
models      → schema (errors + JSON Schema helpers only) — no story types or prompts
pipeline    → schema, inventory, models
qa          → schema, models, inventory
store       → schema
server      → schema, sources, inventory, pipeline, qa, models, store, export
export      → schema
apps/web    → schema only (talks to the server over HTTP)
apps/cli    → engine packages
```
Internal packages export TypeScript source directly (`"exports": "./src/index.ts"`)
and run through `tsx`/Vitest; bundling for distribution is an Epic 15 task.

## Contracts are sacred
- `packages/schema` is the contract between engine and UI. Breaking changes
  require bumping `STORY_SCHEMA_VERSION`, updating fixtures and noting it in
  the decision log.
- Stage IR schemas (`packages/schema/src/stages.ts`) must stay inside the
  portable JSON Schema subset — a test enforces it.
- Models select IDs (`F3.H2.L14`, `U17`, `R5`, `C3`); they never invent line
  numbers.

## Before committing
```
pnpm check     # typecheck + lint + dependency rules + tests
```

## Product guardrails
- This is a change-understanding product, **not** a code reviewer.
- UI work follows `.plan/08-design-language.md` — no AI gradients, cards,
  pills, chat bubbles, or default Tailwind/shadcn looks.
- Never read, store or forward Claude/ChatGPT/Copilot subscription
  credentials. The Claude Code runner only spawns the user's own `claude`.
- Never run model CLIs with the analysed repository as working directory.
