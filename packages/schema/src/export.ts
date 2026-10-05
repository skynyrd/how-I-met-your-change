// Story export (Epic 16): the data inside an exported offline page, and how
// it is placed into the reader template. Shared by the reader in the browser
// (which precomputes highlighting and diagram layouts) and by the engine/CLI
// (`himyc export`), so both write the same file format.
import { z } from "zod";
import { Answer } from "./api";
import { modelLabel } from "./models";
import type { Person, SourceRef } from "./source";
import { ChangeStory, DiffBundle, type StageRecord } from "./story";

export const EXPORT_FORMAT_VERSION = 1 as const;

/**
 * Precomputed syntax highlighting: language (as the inventory names it) → line text → runs of
 * `[length, style, length, style, …]`. The style numbers belong to the
 * reader (apps/web code/highlight.ts); lines that aren't listed are plain.
 */
export const ExportTokens = z.record(
  z.string(),
  z.record(z.string(), z.array(z.number().int().nonnegative())),
);
export type ExportTokens = z.infer<typeof ExportTokens>;

const Point = z.object({ x: z.number(), y: z.number() });

/** A precomputed diagram layout (ELK positions), keyed like the reader's layout cache. */
export const ExportLayout = z.object({
  key: z.string(),
  width: z.number(),
  height: z.number(),
  nodes: z.array(
    z.object({ id: z.string(), x: z.number(), y: z.number(), w: z.number(), h: z.number() }),
  ),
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
  /** The reader precomputes highlighting and layouts; the CLI and engine don't. */
  exportedBy: z.enum(["reader", "cli", "engine"]),
  story: ChangeStory,
  bundle: DiffBundle,
  /** Saved questions and answers (Epic 12), shown read-only. */
  answers: z.array(Answer),
  /** The theme the page opens in (an id from the reader's themes). */
  theme: z.string().optional(),
  tokens: ExportTokens.optional(),
  layouts: z.array(ExportLayout).optional(),
});
export type ExportEnvelope = z.infer<typeof ExportEnvelope>;

// ── the file ────────────────────────────────────────────────────────

/** id of the element that carries the story data in an exported page. */
export const EXPORT_DATA_ID = "himyc-export";
/** `type` of the data element when the JSON is gzipped and base64-encoded. */
export const EXPORT_GZIP_TYPE = "application/x-himyc+gzip-base64";
export type ExportDataEncoding = "json" | "gzip-base64";

/** Above this size (characters of JSON) the data is gzipped. */
export const EXPORT_COMPRESS_ABOVE = 256 * 1024;

/** The empty slots of the reader template (`apps/web`, `vite.export.config.ts`). */
export const EXPORT_TEMPLATE_SLOTS = {
  data: `<script type="application/json" id="${EXPORT_DATA_ID}">null</script>`,
  fonts: `<style id="himyc-fonts"></style>`,
  html: `<html lang="en">`,
} as const;

const MODULE_SCRIPT = '<script type="module"';

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Is this the reader template (or a page made from it)? */
export function isExportTemplate(html: string): boolean {
  const head = html.slice(0, Math.max(0, html.indexOf(MODULE_SCRIPT)));
  return head.includes(EXPORT_TEMPLATE_SLOTS.data) && head.includes(EXPORT_TEMPLATE_SLOTS.fonts);
}

/**
 * Puts the story data, title, theme and fonts into the reader template.
 * Only the part before the app's script is touched, so the script (and its
 * CSP hash) stays exactly as built. Pure string work: no DOM needed.
 */
export function fillExportTemplate(
  template: string,
  fill: {
    /** JSON text, or base64 of gzipped JSON. */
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

/** The raw story data of an exported page (for imports and tests). */
export function readExportData(
  html: string,
): { encoding: ExportDataEncoding; data: string } | null {
  const m = new RegExp(`<script type="([^"]+)" id="${EXPORT_DATA_ID}">([^<]*)</script>`).exec(html);
  if (!m || m[2] === "null") return null;
  if (m[1] === EXPORT_GZIP_TYPE) return { encoding: "gzip-base64", data: m[2]! };
  return { encoding: "json", data: m[2]! };
}

// ── names and what's inside ─────────────────────────────────────────

/**
 * At most `max` characters, ending at a whole word: "add-checkout-retries",
 * not "add-checkout-ret".
 */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  const whole = s[max] === "-" ? head : head.replace(/-[^-]*$/, "");
  return (whole || head).replace(/^[-.]+|[-.]+$/g, "");
}

/** Lower case, letters and digits, "-" between words: "Résumé: add (v2)" → "resume-add-v2". */
const slug = (s: string, max = 80) =>
  cut(
    s
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/-{2,}/g, "-")
      .replace(/^[-.]+|[-.]+$/g, ""),
    max,
  );

const SHA = /^[0-9a-f]{40}$/i;
const shortRev = (rev: string) => (SHA.test(rev) ? rev.slice(0, 7) : rev);
/** HEAD, HEAD~3, @, main^: names that point somewhere else tomorrow. */
const RELATIVE = /^(HEAD|@|ORIG_HEAD|FETCH_HEAD)$|[~^]/i;

/**
 * The commit a story's change names, as a short sha when the source used a
 * moving name: `himyc ~/bovi` stores rev "HEAD", the metadata the commit it
 * resolved to.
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

// ── file names ──────────────────────────────────────────────────────

/** What a story needs to be named: its source and (when at hand) its change. */
export interface ExportNamed {
  source: SourceRef;
  meta?: {
    title?: string | undefined;
    baseSha?: string | undefined;
    headSha?: string | undefined;
    createdAt?: string | undefined;
    mergedAt?: string | undefined;
    commits?: { date?: string | undefined }[] | undefined;
  };
}

/** The parts of a file name template, written `{repo}`, `{title}`… */
export const EXPORT_NAME_PARTS = ["repo", "change", "title", "date"] as const;
export type ExportNamePart = (typeof EXPORT_NAME_PARTS)[number];

/** What each part stands for, with its value for {@link EXPORT_NAME_SAMPLE}. */
export const EXPORT_NAME_PART_INFO: Record<ExportNamePart, { detail: string; example: string }> = {
  repo: { detail: "the repository, or the folder of a local one", example: "shop" },
  change: { detail: "the pull request, or the commit or range", example: "pr482" },
  title: { detail: "the title of the change", example: "add-checkout-retries" },
  date: { detail: "the day the change was made", example: "2026-10-04" },
};

/** Today's names: "shop-pr482-story.html". */
export const DEFAULT_EXPORT_NAME = "{repo}-{change}-story";

/** The names the Settings page offers; any template is allowed ("Custom"). */
export const EXPORT_NAME_PRESETS: readonly { template: string; label: string }[] = [
  { template: DEFAULT_EXPORT_NAME, label: "Repository, change, “story”" },
  { template: "{repo}-{change}", label: "Repository, change" },
  { template: "{repo}-{title}", label: "Repository, title" },
  { template: "{repo}-{change}-{title}", label: "Repository, change, title" },
  { template: "{title}", label: "Title" },
  { template: "{date}-{repo}-{title}", label: "Date, repository, title" },
];

/** A made-up pull request: it shows what a template makes (Settings). */
export const EXPORT_NAME_SAMPLE: ExportNamed = {
  source: { kind: "github-pr", host: "github.com", owner: "acme", repo: "shop", number: 482 },
  meta: { title: "Add checkout retries", mergedAt: "2026-10-04T09:30:00Z" },
};

const NAME_PART = /\{([^{}]*)\}/g;
/** Between the parts: letters, digits, spaces and - _ . only. */
const NAME_LITERAL = /[^A-Za-z0-9._ -]/;
const NAME_MAX = 100;
const PART_LIST = EXPORT_NAME_PARTS.map((p) => `{${p}}`).join(", ");

/**
 * Why a file name template can't be used, in words for the person who wrote
 * it; null when it is fine. The extension is never part of it.
 */
export function checkExportName(template: string): string | null {
  const t = template.trim();
  if (!t) return "Write a name, for example {repo}-{title}.";
  if (t.length > NAME_MAX) return `That name is too long: ${NAME_MAX} characters at most.`;
  const parts = [...t.matchAll(NAME_PART)].map((m) => m[1] ?? "");
  const unknown = parts.find((p) => !(EXPORT_NAME_PARTS as readonly string[]).includes(p));
  if (unknown !== undefined)
    return `“{${unknown}}” is not a part of a name. The parts are ${PART_LIST}.`;
  const odd = NAME_LITERAL.exec(t.replace(NAME_PART, ""));
  if (odd)
    return `Between the parts a name can hold letters, digits, spaces and - _ . but not “${odd[0]}”.`;
  if (!parts.length)
    return `Use at least one part (${PART_LIST}), or every story gets the same name.`;
  if (/\.(html?|md|json)$/i.test(t))
    return "Leave out the extension: himyc adds .html, .md or .json.";
  return null;
}

const folderName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? "repo";

/** The day a change was made (merged, opened or committed), as 2026-10-04; "" when unknown. */
function changeDay(meta: ExportNamed["meta"]): string {
  const at = meta?.mergedAt ?? meta?.createdAt ?? meta?.commits?.at(-1)?.date;
  return at && /^\d{4}-\d{2}-\d{2}/.test(at) ? at.slice(0, 10) : "";
}

/** What a template can use for one story. A part with nothing to say is "". */
export function exportNameParts(story: ExportNamed): Record<ExportNamePart, string> {
  const { source, meta } = story;
  const repo = "repoPath" in source ? folderName(source.repoPath) : source.repo;
  const { base, head } = changeRevs(source, meta);
  return {
    repo: slug(repo),
    change: slug(
      source.kind === "github-pr" ? `pr${source.number}` : base ? `${base}-${head}` : head,
      50,
    ),
    title: slug(meta?.title ?? "", 60),
    date: changeDay(meta),
  };
}

/** Names Windows keeps for devices, with or without an extension. */
const DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function fillName(parts: Record<ExportNamePart, string>, template: string): string {
  const text = template
    .replace(NAME_PART, (_, part: string) => parts[part as ExportNamePart] ?? "")
    // a part with nothing to say leaves its separators behind
    .replace(/[^A-Za-z0-9._ -]+/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/ {2,}/g, " ")
    .replace(/^[-._ ]+|[-._ ]+$/g, "");
  const name = cut(text, NAME_MAX);
  return DEVICE_NAME.test(name) ? `${name}-story` : name;
}

/**
 * The file name of an export: the template (Settings) filled in for this
 * story, then the extension. A template that can't be used (see
 * {@link checkExportName}) names the file as {@link DEFAULT_EXPORT_NAME} does.
 * "shop-pr482-story.html", "shop-add-checkout-retries.md".
 */
export function exportFileName(
  story: ExportNamed,
  ext: "html" | "md" | "json",
  template: string = DEFAULT_EXPORT_NAME,
): string {
  const parts = exportNameParts(story);
  const wanted = template.trim();
  const base =
    (checkExportName(wanted) ? "" : fillName(parts, wanted)) ||
    fillName(parts, DEFAULT_EXPORT_NAME) ||
    "change";
  return `${base}.${ext}`;
}

/**
 * The code an export carries (for the privacy summary, D16.5): changed files
 * with their diff lines, and unchanged files the model read for context.
 */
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

// ── what an offline page carries ────────────────────────────────────

const folderOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

/** "acme/shop on GitHub", "bovi (a local repository)": for the privacy summary. */
export function describeExportRepo(s: SourceRef): string {
  if ("owner" in s) return `${s.owner}/${s.repo} on GitHub`;
  return `${folderOf(s.repoPath)} (a local repository)`;
}

export type ExportFormat = "html" | "md" | "json";

const count = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/**
 * The code a file of this format carries, for the privacy summary (D16.5):
 * "15 changed files and 1 unchanged file read for context · 1,234 lines of
 * code (…)", or for Markdown the code its steps explain.
 */
export function exportCodeText(bundle: DiffBundle, format: ExportFormat): string {
  const code = exportedCode(bundle);
  if (format === "md")
    return `The code each step explains, from up to ${count(code.files, "changed file")}${code.contextFiles ? `, and excerpts of ${count(code.contextFiles, "unchanged file")}` : ""}`;
  return `${count(code.files, "changed file")}${code.contextFiles ? ` and ${count(code.contextFiles, "unchanged file")} read for context` : ""} · ${count(code.lines, "line")} of code (the changes with a few lines around them)`;
}

/**
 * What the story data (JSON) carries besides the story and its code: "the
 * repository's path on this computer, author names and emails, cost
 * estimates". The offline page and the Markdown name the authors but leave
 * out the path, the emails and the costs (see {@link shareableStory}). "" when none.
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

/** "pull request #482", "commit 39fb74b (HEAD)", "main…feature": the change an export holds. */
export function describeExportChange(story: {
  source: SourceRef;
  meta?: { baseSha?: string; headSha?: string };
}): string {
  const s = story.source;
  if (s.kind === "github-pr") return `pull request #${s.number}`;
  const { base, head } = changeRevs(s, story.meta);
  if (!base) {
    const rev = s.kind === "local-commit" ? s.rev : head;
    // "commit 39fb74b (HEAD)": the commit the name pointed at when the story was told
    return `commit ${head}${rev !== head && !rev.startsWith(head) ? ` (${rev})` : ""}`;
  }
  return `${base}…${head}`;
}

/**
 * The story as an offline page carries it (D16.5): a teammate reads the
 * change, not this computer. The repository's path becomes its folder name
 * ("/Users/me/Workspace/bovi" → "bovi"); authors keep their names (the page
 * shows them) but not their emails; cost estimates and token counts are left
 * out. The result is still a valid ChangeStory.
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

// ── who wrote it ────────────────────────────────────────────────────

/**
 * The models that wrote the story, then the ones that sorted its changes
 * (triage), by readable name; the model that answered wins over the alias
 * asked for. Hand-written stages name no model.
 */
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

/** "Opus 5.5, changes sorted by Haiku 4.5" — "" when no model wrote the story. */
export function storyModelsText(stages: StageRecord[]): string {
  const { writing, sorting } = storyModelNames(stages);
  if (!writing.length) return sorting.length ? `changes sorted by ${joinAnd(sorting)}` : "";
  return `${joinAnd(writing)}${sorting.length ? `, changes sorted by ${joinAnd(sorting)}` : ""}`;
}

// ── Markdown for a pull request description ─────────────────────────

/** GitHub refuses pull request descriptions longer than 65,536 characters. */
export const PR_DESCRIPTION_LIMIT = 65_536;

/**
 * "58,790 characters · fits a pull request description", or
 * "124k characters — longer than a GitHub PR description allows (65,536)".
 * Said the same way by the export dialog and `himyc export`.
 */
export function markdownFitText(length: number, limit = PR_DESCRIPTION_LIMIT): string {
  if (length <= limit)
    return `${length.toLocaleString("en")} characters · fits a pull request description`;
  return `${Math.round(length / 1000).toLocaleString("en")}k characters — longer than a GitHub PR description allows (${limit.toLocaleString("en")})`;
}

// ── fonts inside the file ───────────────────────────────────────────

/** The house theme's fonts (Paper and Ink): what pages made without a browser embed. */
export const HOUSE_FONTS = {
  // one sans for the UI and the prose: the story reads like an app, not a book
  serif: "Inter Variable",
  sans: "Inter Variable",
  mono: "JetBrains Mono Variable",
} as const;

/**
 * The rule with its WOFF2 file inlined and every other source dropped: a
 * fallback such as `url(/assets/x.woff) format("woff")` would point outside
 * the file (and break the page's CSP).
 */
export function inlineFontRule(cssText: string, dataUrl: string): string {
  return cssText.replace(/src\s*:[^;}]*/, (src) => {
    const format = /url\([^)]*\)\s*(format\([^)]*\))?/.exec(src)?.[1] ?? 'format("woff2")';
    return `src: url(${dataUrl}) ${format}`;
  });
}

export interface FontFaceInfo {
  /** The rule as written. */
  cssText: string;
  /** Its first family name, unquoted. */
  family: string;
  /** Its WOFF2 file, as the rule names it; null when it has none. */
  woff2: string | null;
  italic: boolean;
  /** Does its unicode-range include basic Latin letters? */
  latin: boolean;
}

const prop = (css: string, name: string) =>
  new RegExp(`(?:^|[;{\\s])${name}\\s*:\\s*([^;}]*)`, "i").exec(css)?.[1]?.trim() ?? "";

/** The first family of a font-family value, unquoted. */
export function firstFamily(value: string): string {
  return (value.split(",")[0] ?? "").trim().replace(/^["']|["']$/g, "");
}

/** Does a unicode-range include basic Latin letters? (No range means all of Unicode.) */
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

/** What an `@font-face` rule is for; null for any other rule. */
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

/** Every `@font-face` rule in a stylesheet's text. */
export function fontFacesIn(css: string): FontFaceInfo[] {
  return [...css.matchAll(/@font-face\s*\{[^}]*\}/gi)].flatMap((m) => fontFaceInfo(m[0]) ?? []);
}

/**
 * The faces a page needs for these families: Latin, WOFF2, upright styles
 * first (they carry most of the text).
 */
export function pickFontFaces(faces: FontFaceInfo[], families: Iterable<string>): FontFaceInfo[] {
  const want = new Set(families);
  return faces
    .filter((f) => want.has(f.family) && f.latin && f.woff2)
    .sort((a, b) => Number(a.italic) - Number(b.italic));
}
