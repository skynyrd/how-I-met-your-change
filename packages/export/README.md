# @himyc/export

Story export, used by the engine (`GET /api/stories/:id/export`) and the CLI
(`himyc export`).

- `storyToMarkdown(story, bundle, {answers, maxLength})` renders the story as
  Markdown for a pull request description: "In short" (the seven answers),
  each step's code folded in `<details>` with its notes under fenced `diff`
  snippets, diagrams as Mermaid, claims as footnotes, model versions in the
  footer. It tries to fit `maxLength` (GitHub's 65,536 by default) in this
  order: the whole story, shorter and fewer snippets, only the noted lines
  ±2, the notes as `path:line: note` without code, and finally the first notes
  of each step. The colophon says whether the result fits.
- `markdownInfo(…)` returns the same Markdown with
  `{markdown, length, limit, fits, level}`.
- `buildEnvelope(…)` and `renderExportHtml(template, envelope)` build the
  offline page: the reader template (`apps/web` `dist/export/reader.html`) with
  the `ExportEnvelope` from `@himyc/schema` inside, gzipped when big. The
  envelope carries `shareableStory()`, which names the repository by its folder
  and drops costs. Pages built here have no precomputed highlighting; the
  reader's Export menu adds it. `houseFontCss(webRoot)` embeds the house fonts
  from the built reader.
- `storyJson(story, bundle)` returns `{story, bundle}`, the same shape
  `himyc --out` writes.

Depends on `@himyc/schema` only.
