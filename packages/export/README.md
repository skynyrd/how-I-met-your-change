# @himyc/export

Story export (Epic 16), shared by the engine (`GET /api/stories/:id/export`)
and the CLI (`himyc export`):

- `storyToMarkdown(story, bundle, {answers})` — the story as Markdown for a
  pull request description: each step's notes under fenced `diff` snippets,
  diagrams as Mermaid, claims as footnotes, model versions in the footer.
- `buildEnvelope(…)` and `renderExportHtml(template, envelope)` — the offline
  page: the reader template (`apps/web` `dist/export/reader.html`) with the
  `ExportEnvelope` (packages/schema) inside, gzipped when big. Pages made
  here have no precomputed highlighting; the reader's own Export adds it.
- `storyJson(story, bundle)` — `{story, bundle}`, as `himyc --out` writes it.

Depends on `@himyc/schema` only. See [`.plan/16`](../../.plan/16-export-and-sharing.md).
