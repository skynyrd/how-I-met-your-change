// Assembling an export (Epic 16): the envelope, the offline page from the
// reader template, and the {story, bundle} JSON that `himyc --out` writes.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  type Answer,
  type ChangeStory,
  type DiffBundle,
  EXPORT_COMPRESS_ABOVE,
  EXPORT_FORMAT_VERSION,
  type ExportEnvelope,
  type ExportLayout,
  type ExportTokens,
  exportedCode,
  fillExportTemplate,
  fontFacesIn,
  HOUSE_FONTS,
  inlineFontRule,
  pickFontFaces,
  shareableStory,
} from "@himyc/schema";

export interface EnvelopeInput {
  story: ChangeStory;
  bundle: DiffBundle;
  /** Saved questions; only this story's finished answers are kept. */
  answers?: Answer[];
  exportedBy: ExportEnvelope["exportedBy"];
  exportedAt?: string;
  theme?: string;
  tokens?: ExportTokens;
  layouts?: ExportLayout[];
}

/**
 * The data inside an offline page. The story is the shareable one: the
 * repository by its folder name, no cost estimates or token counts.
 */
export function buildEnvelope(input: EnvelopeInput): ExportEnvelope {
  const answers = (input.answers ?? []).filter(
    (a) => a.storyId === input.story.id && a.status === "done",
  );
  return {
    kind: "himyc-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    exportedBy: input.exportedBy,
    story: shareableStory(input.story),
    bundle: input.bundle,
    answers,
    ...(input.theme ? { theme: input.theme } : {}),
    ...(input.tokens ? { tokens: input.tokens } : {}),
    ...(input.layouts ? { layouts: input.layouts } : {}),
  };
}

/**
 * The offline page: the reader template (apps/web dist/export/reader.html)
 * with the envelope inside — gzipped when big. Made without a browser, so
 * there is no precomputed highlighting (code shows plain) unless the
 * envelope carries tokens, and diagrams use the reader's simple layout.
 */
export function renderExportHtml(
  template: string,
  envelope: ExportEnvelope,
  opts: { fontCss?: string; compressAbove?: number } = {},
): string {
  const json = JSON.stringify(envelope);
  const gzip = json.length > (opts.compressAbove ?? EXPORT_COMPRESS_ABOVE);
  return fillExportTemplate(template, {
    data: gzip ? gzipSync(json, { level: 9 }).toString("base64") : json,
    encoding: gzip ? "gzip-base64" : "json",
    title: `${envelope.story.meta.title} — How I Met Your Change`,
    ...(envelope.theme ? { theme: envelope.theme } : {}),
    ...(opts.fontCss ? { fontCss: opts.fontCss } : {}),
  });
}

/**
 * The house theme's fonts (Paper and Ink) as `@font-face` rules with the
 * WOFF2 files inlined, read from the built reader (apps/web dist): what an
 * offline page made without a browser embeds. Latin only, upright first;
 * faces past the budget are left out (the page falls back to system fonts
 * for them). "" when the reader isn't built.
 */
export function houseFontCss(webRoot: string, budget = 1_200_000): string {
  const assets = join(webRoot, "assets");
  if (!existsSync(assets)) return "";
  const css = readdirSync(assets)
    .filter((f) => f.endsWith(".css"))
    .map((f) => readFileSync(join(assets, f), "utf8"))
    .join("\n");
  const out: string[] = [];
  let used = 0;
  for (const face of pickFontFaces(fontFacesIn(css), Object.values(HOUSE_FONTS))) {
    // "/assets/x.woff2" (or "./x.woff2" beside the stylesheet)
    const name = face.woff2!.split(/[?#]/)[0]!.split("/").pop()!;
    const file = join(assets, name);
    if (!existsSync(file)) continue;
    const data = `data:font/woff2;base64,${readFileSync(file).toString("base64")}`;
    if (used + data.length > budget) continue;
    used += data.length;
    out.push(inlineFontRule(face.cssText, data));
  }
  return out.join("\n");
}

/** `{story, bundle}`, exactly as `himyc <input> --out` writes it. */
export function storyJson(story: ChangeStory, bundle: DiffBundle): string {
  return JSON.stringify({ story, bundle }, null, 2);
}

/** The privacy summary (D16.5) as lines of text, for the CLI. */
export function privacySummary(envelope: Pick<ExportEnvelope, "story" | "bundle" | "answers">) {
  const code = exportedCode(envelope.bundle);
  const qa = envelope.answers.length;
  const n = (k: number, word: string) => `${k.toLocaleString("en")} ${word}${k === 1 ? "" : "s"}`;
  const files = `${n(code.files, "changed file")}${code.contextFiles ? ` and ${n(code.contextFiles, "unchanged file")} read for context` : ""}`;
  return [
    `Includes ${files}: ${n(code.lines, "line")} of code${qa ? `, and ${n(qa, "saved question")}` : ""}.`,
    "Anyone with this file can read this code.",
  ];
}
