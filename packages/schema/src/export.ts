// Story export (Epic 16): the data inside an exported offline page, and how
// it is placed into the reader template. Shared by the reader in the browser
// (which precomputes highlighting and diagram layouts) and by the engine/CLI
// (`himyc export`), so both write the same file format.
import { z } from "zod";
import { Answer } from "./api";
import type { SourceRef } from "./source";
import { ChangeStory, DiffBundle } from "./story";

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

/** "bovi-5975565-story.html" */
export function exportFileName(
  story: { source: SourceRef; meta?: { baseSha?: string; headSha?: string } },
  ext: "html" | "md" | "json",
): string {
  return `${exportBaseName(story.source, story.meta) || "change"}-story.${ext}`;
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
