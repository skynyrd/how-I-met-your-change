# @himyc/export

Story export (Epic 16), shared by the engine (`GET /api/stories/:id/export`)
and the CLI (`himyc export`):

- `storyToMarkdown(story, bundle, {answers, maxLength})` — the story as
  Markdown for a pull request description: "In short" (the seven answers),
  each step's code folded in `<details>` with its notes under fenced `diff`
  snippets, diagrams as Mermaid, claims as footnotes, model versions in the
  footer. It always tries to fit `maxLength` (default GitHub's 65,536): the
  whole story, then shorter and fewer snippets, then only the noted lines
  ±2, then the notes as `path:line — note` without code, then the first
  notes of each step. The colophon says truthfully whether it fits.
- `markdownInfo(…)` — the same, with `{markdown, length, limit, fits, level}`.
- `buildEnvelope(…)` and `renderExportHtml(template, envelope)` — the offline
  page: the reader template (`apps/web` `dist/export/reader.html`) with the
  `ExportEnvelope` (packages/schema) inside, gzipped when big. The envelope
  carries `shareableStory()`: the repository by its folder name, no costs.
  Pages made here have no precomputed highlighting; the reader's Export adds
  it. `houseFontCss(webRoot)` embeds the house fonts from the built reader.
- `storyJson(story, bundle)` — `{story, bundle}`, as `himyc --out` writes it.

Depends on `@himyc/schema` only. See [`.plan/16`](../../.plan/16-export-and-sharing.md).
