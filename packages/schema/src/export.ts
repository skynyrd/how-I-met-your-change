// The data inside an exported offline page and how it goes into the reader
// template. The browser reader and the engine/CLI both use this, so they write
// the same file format.
import { z } from "zod";
import { Answer, LibraryItem, libraryItem, libraryRepo, librarySource } from "./api";
import { modelLabel } from "./models";
import { describeSource, type Person, SourceRef } from "./source";
import { ChangeStory, DiffBundle, type StageRecord } from "./story";

export const EXPORT_FORMAT_VERSION = 1 as const;

/**
 * Precomputed highlighting: language -> line text -> `[length, style, length, style, ...]`.
 * Style numbers come from apps/web code/highlight.ts; unlisted lines are plain.
 */
export const ExportTokens = z.record(
  z.string(),
  z.record(z.string(), z.array(z.number().int().nonnegative())),
);
export type ExportTokens = z.infer<typeof ExportTokens>;

const Point = z.object({ x: z.number(), y: z.number() });

/** A precomputed diagram layout, keyed like the reader's layout cache. */
export const ExportLayout = z.object({
  key: z.string(),
  width: z.number(),
  height: z.number(),
  nodes: z.array(
    z.object({ id: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  ),
  groups: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        x: z.number(),
        y: z.number(),
        w: z.number(),
        h: z.number(),
      }),
    )
    .optional(),
  edges: z.array(
    z.object({
      key: z.string(),
      from: z.string(),
      to: z.string(),
      points: z.array(Point),
      label: z
        .object({ text: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() })
        .optional(),
    }),
  ),
});
export type ExportLayout = z.infer<typeof ExportLayout>;

export const ExportEnvelope = z.object({
  kind: z.literal("himyc-export"),
  formatVersion: z.literal(EXPORT_FORMAT_VERSION),
  exportedAt: z.string(),
  /** Only the reader precomputes highlighting and layouts. */
  exportedBy: z.enum(["reader", "cli", "engine"]),
  story: ChangeStory,
  bundle: DiffBundle,
  /** Saved questions and answers, shown read-only. */
  answers: z.array(Answer),
  /** A theme id from the reader. */
  theme: z.string().optional(),
  tokens: ExportTokens.optional(),
  layouts: z.array(ExportLayout).optional(),
});
export type ExportEnvelope = z.infer<typeof ExportEnvelope>;

export const EXPORT_DATA_ID = "himyc-export";
/** `type` of the data element when the JSON is gzipped and base64-encoded. */
export const EXPORT_GZIP_TYPE = "application/x-himyc+gzip-base64";
export type ExportDataEncoding = "json" | "gzip-base64";

/** Above this many characters of JSON the data is gzipped. */
export const EXPORT_COMPRESS_ABOVE = 256 * 1024;

/** Empty slots in the reader template (apps/web/vite.export.config.ts). */
export const EXPORT_TEMPLATE_SLOTS = {
  data: `<script type="application/json" id="${EXPORT_DATA_ID}">null</script>`,
  fonts: `<style id="himyc-fonts"></style>`,
  html: `<html lang="en">`,
} as const;

const MODULE_SCRIPT = '<script type="module"';

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function isExportTemplate(html: string): boolean {
  const head = html.slice(0, Math.max(0, html.indexOf(MODULE_SCRIPT)));
  return head.includes(EXPORT_TEMPLATE_SLOTS.data) && head.includes(EXPORT_TEMPLATE_SLOTS.fonts);
}

/**
 * Only the part before the app's script is touched, so the script and its
 * CSP hash stay exactly as built.
 */
export function fillExportTemplate(
  template: string,
  fill: {
    data: string;
    encoding: ExportDataEncoding;
    title: string;
    theme?: string;
    /** `@font-face` rules with data: URLs. */
    fontCss?: string;
  },
): string {
  if (!isExportTemplate(template))
    throw new Error("Not the offline reader template (rebuild it with `pnpm build:web`)");
  const cut = template.indexOf(MODULE_SCRIPT);
  let head = template.slice(0, cut);
  const tail = template.slice(cut);
  const put = (slot: string, value: string) => {
    const i = head.indexOf(slot);
    if (i !== -1) head = head.slice(0, i) + value + head.slice(i + slot.length);
  };
  const data =
    fill.encoding === "json"
      ? // `<` can't close the element (or open a comment) once escaped; JSON.parse reads it back
        `<script type="application/json" id="${EXPORT_DATA_ID}">${fill.data.replace(/</g, "\\u003c")}</script>`
      : `<script type="${EXPORT_GZIP_TYPE}" id="${EXPORT_DATA_ID}">${fill.data.replace(/[^A-Za-z0-9+/=]/g, "")}</script>`;
  put(EXPORT_TEMPLATE_SLOTS.data, data);
  if (fill.fontCss)
    put(
      EXPORT_TEMPLATE_SLOTS.fonts,
      `<style id="himyc-fonts">${fill.fontCss.replace(/<\/?style/gi, "")}</style>`,
    );
  if (fill.theme)
    put(EXPORT_TEMPLATE_SLOTS.html, `<html lang="en" data-theme="${escapeHtml(fill.theme)}">`);
  head = head.replace(/<title>[^<]*<\/title>/, () => `<title>${escapeHtml(fill.title)}</title>`);
  return head + tail;
}

export function readExportData(
  html: string,
): { encoding: ExportDataEncoding; data: string } | null {
  const m = new RegExp(`<script type="([^"]+)" id="${EXPORT_DATA_ID}">([^<]*)</script>`).exec(html);
  if (!m || m[2] === "null") return null;
  if (m[1] === EXPORT_GZIP_TYPE) return { encoding: "gzip-base64", data: m[2]! };
  return { encoding: "json", data: m[2]! };
}

/** In the head of every offline page: a cheap first check for one. */
export const EXPORT_GENERATOR_META = '<meta name="generator" content="How I Met Your Change">';

/** Enough of a page from another himyc version to build a card. */
const LooseEnvelope = z.object({
  kind: z.literal("himyc-export"),
  exportedAt: z.string().optional(),
  story: z.object({
    id: z.string().max(200),
    headline: z.string().max(2000),
    status: z.string().optional(),
    source: z.unknown().optional(),
    meta: z.object({ headSha: z.string() }).partial().optional(),
    provenance: z.object({ generatedAt: z.string() }).partial().optional(),
  }),
});

/**
 * The library card for an exported page. Pages from older or newer versions
 * still get a reduced card, since each page opens with its own reader.
 */
export function exportPageCard(raw: unknown): { exportedAt?: string; story: LibraryItem } | null {
  const full = ExportEnvelope.safeParse(raw);
  if (full.success) {
    const { story, bundle, exportedAt } = full.data;
    return { exportedAt, story: libraryItem(story, bundle.inventory.stats) };
  }
  const loose = LooseEnvelope.safeParse(raw);
  if (!loose.success) return null;
  const { story, exportedAt } = loose.data;
  const source = SourceRef.safeParse(story.source);
  const status = LibraryItem.shape.status.safeParse(story.status);
  const generatedAt = story.provenance?.generatedAt ?? exportedAt;
  const change = source.success ? librarySource(source.data, story.meta?.headSha) : undefined;
  return {
    ...(exportedAt ? { exportedAt } : {}),
    story: {
      id: story.id,
      title: story.headline,
      source: source.success ? describeSource(source.data) : "",
      generatedAt: generatedAt ?? "",
      status: status.success ? status.data : "complete",
      ...(source.success ? { repo: libraryRepo(source.data) } : {}),
      ...(change ? { sourceKind: change.kind, sourceLabel: change.label } : {}),
    },
  };
}

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 80);

const SHA = /^[0-9a-f]{40}$/i;
const shortRev = (rev: string) => (SHA.test(rev) ? rev.slice(0, 7) : rev);
/** HEAD, HEAD~3, @, main^: names that point somewhere else tomorrow. */
const RELATIVE = /^(HEAD|@|ORIG_HEAD|FETCH_HEAD)$|[~^]/i;

/**
 * Short shas instead of moving names: `himyc ~/bovi` stores rev "HEAD", and the
 * metadata has the commit it resolved to.
 */
export function changeRevs(
  source: SourceRef,
  meta?: { baseSha?: string; headSha?: string },
): { base?: string; head: string } {
  const pick = (rev: string, sha: string | undefined, always: boolean) =>
    sha && SHA.test(sha) && !SHA.test(rev) && (always || RELATIVE.test(rev))
      ? sha.slice(0, 7)
      : shortRev(rev);
  switch (source.kind) {
    case "github-pr":
      return { head: `#${source.number}` };
    case "github-commit":
      return { head: shortRev(source.sha) };
    case "local-commit":
      // a commit is its sha: "main" today is another commit next week
      return { head: pick(source.rev, meta?.headSha, true) };
    case "github-compare":
    case "local-range":
      return {
        base: pick(source.base, meta?.baseSha, false),
        head: pick(source.head, meta?.headSha, false),
      };
  }
}

/** "bovi-5975565", "shop-pr482": the repository and the change, for file names. */
export function exportBaseName(
  source: SourceRef,
  meta?: { baseSha?: string; headSha?: string },
): string {
  const folder = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? "repo";
  const repo = "repoPath" in source ? folder(source.repoPath) : source.repo;
  if (source.kind === "github-pr") return slug(`${repo}-pr${source.number}`);
  const { base, head } = changeRevs(source, meta);
  return slug(base ? `${repo}-${base}-${head}` : `${repo}-${head}`);
}

export function exportFileName(
  story: { source: SourceRef; meta?: { baseSha?: string; headSha?: string } },
  ext: "html" | "md" | "json",
): string {
  return `${exportBaseName(story.source, story.meta) || "change"}-story.${ext}`;
}

/** For the privacy summary: changed files and unchanged context files. */
export function exportedCode(bundle: DiffBundle): {
  files: number;
  contextFiles: number;
  lines: number;
} {
  const files = new Set(bundle.inventory.hunks.map((h) => h.fileId));
  const context = new Set(bundle.contextWindows.map((w) => w.fileId));
  const lines =
    bundle.inventory.hunks.reduce((n, h) => n + h.lines.length, 0) +
    bundle.contextWindows.reduce((n, w) => n + w.lines.length, 0);
  return { files: files.size, contextFiles: context.size, lines };
}

const folderOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** "acme/shop on GitHub", "bovi (a local repository)" */
export function describeExportRepo(s: SourceRef): string {
  if ("owner" in s) return `${s.owner}/${s.repo} on GitHub`;
  return `${folderOf(s.repoPath)} (a local repository)`;
}

export type ExportFormat = "html" | "md" | "json";

const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

export function exportCodeText(bundle: DiffBundle, format: ExportFormat): string {
  const code = exportedCode(bundle);
  if (format === "md")
    return `The code each step explains, from up to ${count(code.files, "changed file")}${code.contextFiles ? `, and excerpts of ${count(code.contextFiles, "unchanged file")}` : ""}`;
  return `${count(code.files, "changed file")}${code.contextFiles ? ` and ${count(code.contextFiles, "unchanged file")} read for context` : ""} · ${count(code.lines, "line")} of code (the changes with a few lines around them)`;
}

/**
 * What the JSON carries besides the story and its code. The offline page and
 * the Markdown leave out the path, emails and costs (see {@link shareableStory}).
 */
export function exportAlsoText(story: ChangeStory): string {
  const also = [
    ...("repoPath" in story.source ? ["the repository's path on this computer"] : []),
    ...(story.meta.authors.some((a) => a.email)
      ? ["author names and emails"]
      : story.meta.authors.length
        ? ["author names"]
        : []),
    ...(story.provenance.stages.some((s) => s.costUsd !== undefined) ? ["cost estimates"] : []),
  ];
  return also.length ? `${also[0]![0]!.toUpperCase()}${also.join(", ").slice(1)}` : "";
}

/** "pull request #482", "commit 39fb74b (HEAD)", "main…feature" */
export function describeExportChange(story: {
  source: SourceRef;
  meta?: { baseSha?: string; headSha?: string };
}): string {
  const s = story.source;
  if (s.kind === "github-pr") return `pull request #${s.number}`;
  const { base, head } = changeRevs(s, story.meta);
  if (!base) {
    const rev = s.kind === "local-commit" ? s.rev : head;
    return `commit ${head}${rev !== head && !rev.startsWith(head) ? ` (${rev})` : ""}`;
  }
  return `${base}…${head}`;
}

/**
 * The story without details about this computer: the repository path becomes
 * its folder name, author emails, costs and token counts are dropped. The
 * result is still a valid ChangeStory.
 */
export function shareableStory(story: ChangeStory): ChangeStory {
  const source =
    "repoPath" in story.source
      ? { ...story.source, repoPath: folderOf(story.source.repoPath) }
      : story.source;
  const person = ({ email: _e, ...p }: Person): Person => p;
  const meta = {
    ...story.meta,
    authors: story.meta.authors.map(person),
    commits: story.meta.commits.map((c) => ({ ...c, author: person(c.author) })),
  };
  const stages = story.provenance.stages.map(
    ({ costUsd: _c, costKind: _k, inputTokens: _i, outputTokens: _o, ...stage }) => stage,
  );
  return { ...story, source, meta, provenance: { ...story.provenance, stages } };
}

/** The model that answered wins over the alias asked for. Hand-written stages name no model. */
export function storyModelNames(stages: StageRecord[]): { writing: string[]; sorting: string[] } {
  const used = stages.filter((s) => s.runner !== "human" && s.model.trim() !== "");
  const names = (list: StageRecord[]) => [
    ...new Set(list.map((s) => modelLabel(s.servedModel ?? s.model))),
  ];
  return {
    writing: names(used.filter((s) => !s.name.startsWith("triage"))),
    sorting: names(used.filter((s) => s.name.startsWith("triage"))),
  };
}

const joinAnd = (xs: string[]) =>
  xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}` : (xs[0] ?? "");

/** "Opus 5.5, changes sorted by Haiku 4.5", or "" when no model wrote the story. */
export function storyModelsText(stages: StageRecord[]): string {
  const { writing, sorting } = storyModelNames(stages);
  if (!writing.length) return sorting.length ? `changes sorted by ${joinAnd(sorting)}` : "";
  return `${joinAnd(writing)}${sorting.length ? `, changes sorted by ${joinAnd(sorting)}` : ""}`;
}

/** GitHub refuses pull request descriptions longer than 65,536 characters. */
export const PR_DESCRIPTION_LIMIT = 65_536;

/** Shared by the export dialog and `himyc export`. */
export function markdownFitText(length: number, limit = PR_DESCRIPTION_LIMIT): string {
  if (length <= limit)
    return `${length.toLocaleString("en")} characters · fits a pull request description`;
  return `${Math.round(length / 1000).toLocaleString("en")}k characters, longer than a GitHub PR description allows (${limit.toLocaleString("en")})`;
}

/** Fonts embedded by pages made without a browser (the Paper and Ink themes). */
export const HOUSE_FONTS = {
  // one sans for the UI and the prose: the story reads like an app, not a book
  serif: "Inter Variable",
  sans: "Inter Variable",
  mono: "JetBrains Mono Variable",
} as const;

/**
 * Inlines the WOFF2 file and drops every other source: a fallback such as
 * `url(/assets/x.woff)` would point outside the file and break the page's CSP.
 */
export function inlineFontRule(cssText: string, dataUrl: string): string {
  return cssText.replace(/src\s*:[^;}]*/, (src) => {
    const format = /url\([^)]*\)\s*(format\([^)]*\))?/.exec(src)?.[1] ?? 'format("woff2")';
    return `src: url(${dataUrl}) ${format}`;
  });
}

export interface FontFaceInfo {
  cssText: string;
  /** First family name, unquoted. */
  family: string;
  woff2: string | null;
  italic: boolean;
  /** unicode-range includes basic Latin letters. */
  latin: boolean;
}

const prop = (css: string, name: string) =>
  new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]*)`, "i").exec(css)?.[1]?.trim() ?? "";

export function firstFamily(value: string): string {
  return (value.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

/** No range means all of Unicode. */
export function coversLatin(range: string): boolean {
  if (!range.trim()) return true;
  return range.split(",").some((part) => {
    const m = /U\+([0-9A-F?]+)(?:-([0-9A-F]+))?/i.exec(part.trim());
    if (!m) return false;
    const lo = Number.parseInt(m[1]!.replace(/\?/g, "0"), 16);
    const hi = m[2] ? Number.parseInt(m[2], 16) : Number.parseInt(m[1]!.replace(/\?/g, "F"), 16);
    return lo <= 0x41 && hi >= 0x7a;
  });
}

export function fontFaceInfo(cssText: string): FontFaceInfo | null {
  if (!/^\s*@font-face/i.test(cssText)) return null;
  const src = prop(cssText, "src");
  const woff2 =
    [...src.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)]
      .map((m) => m[1]!)
      .find((u) => /\.woff2(\?|#|$)/.test(u)) ?? null;
  return {
    cssText,
    family: firstFamily(prop(cssText, "font-family")),
    woff2,
    italic: /italic|oblique/i.test(prop(cssText, "font-style")),
    latin: coversLatin(prop(cssText, "unicode-range")),
  };
}

export function fontFacesIn(css: string): FontFaceInfo[] {
  return [...css.matchAll(/@font-face\s*\{[^}]*\}/gi)].flatMap((m) => fontFaceInfo(m[0]) ?? []);
}

/** Latin WOFF2 faces for these families, upright styles first. */
export function pickFontFaces(faces: FontFaceInfo[], families: Iterable<string>): FontFaceInfo[] {
  const want = new Set(families);
  return faces
    .filter((f) => want.has(f.family) && f.latin && f.woff2)
    .sort((a, b) => Number(a.italic) - Number(b.italic));
}
