import {
  type Answer,
  type Block,
  type ChangeStory,
  type DiagramSpec,
  EXPORT_COMPRESS_ABOVE,
  EXPORT_FORMAT_VERSION,
  type ExportEnvelope,
  fillExportTemplate,
  shareableStory,
} from "@himyc/schema";
import { precomputeTokens } from "../code/highlight";
import type { StoryModel } from "../data/model";
import { precomputeLayouts } from "../diagram/layout";
import { themeFontCss } from "./fonts";

// Building an offline page in the browser (Epic 16): this reader computes
// highlighting and diagram layouts with its own code (D16.3), takes the
// current theme's fonts, and fills the offline reader template with all of it.

/** Every diagram the story can show. */
export function storyDiagrams(story: ChangeStory): DiagramSpec[] {
  const fromBlocks = (blocks: Block[] = []) =>
    blocks.flatMap((b) =>
      b.type === "diagram"
        ? [b.diagram]
        : b.type === "before-after"
          ? [b.value.before, b.value.after]
          : [],
    );
  return [
    ...fromBlocks(story.problem?.body),
    ...fromBlocks(story.solution?.body),
    ...(story.solution?.beforeAfter
      ? [story.solution.beforeAfter.before, story.solution.beforeAfter.after]
      : []),
    ...story.concepts.flatMap((c) => fromBlocks(c.body)),
    ...(story.synthesis ? [story.synthesis.flow] : []),
  ];
}

/** Every hunk, each side as one block (so multi-line comments and strings color right). */
export function codeBlocks(model: StoryModel): { language: string; lines: string[] }[] {
  const inv = model.bundle.inventory;
  const lang = new Map(inv.files.map((f) => [f.id, f.language ?? ""]));
  return inv.hunks.flatMap((h) => {
    const language = lang.get(h.fileId) ?? "";
    if (!language) return [];
    return [
      { language, lines: h.lines.filter((l) => l.kind !== "add").map((l) => l.text) },
      { language, lines: h.lines.filter((l) => l.kind !== "del").map((l) => l.text) },
    ];
  });
}

/** The theme on screen now, resolving "Auto" to day or night. */
export function currentTheme(): string {
  return (
    document.documentElement.getAttribute("data-theme") ??
    (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
  );
}

/** The offline reader template, built by `vite.export.config.ts`. */
async function fetchTemplate(): Promise<string> {
  try {
    if (import.meta.env.DEV) {
      // the dev server rewrites HTML it serves; read the built file as text instead
      const path = "/dist/export/reader.html?raw";
      return ((await import(/* @vite-ignore */ path)) as { default: string }).default;
    }
    const res = await fetch("/export/reader.html", { cache: "no-cache" });
    if (!res.ok) throw new Error(String(res.status));
    return await res.text();
  } catch {
    throw new Error("The offline reader isn't built yet. Run `pnpm build:web`, then try again.");
  }
}

async function gzipBase64(text: string): Promise<string> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface OfflineOptions {
  answers: Answer[];
  theme: string;
  onProgress?: (what: string) => void;
}

/** One self-contained HTML file with the story, its code and the current theme. */
export async function offlinePage(model: StoryModel, opts: OfflineOptions): Promise<Blob> {
  const say = opts.onProgress ?? (() => {});
  const template = await fetchTemplate();
  say("Highlighting the code");
  const tokens = await precomputeTokens(codeBlocks(model));
  say("Laying out the diagrams");
  const layouts = await precomputeLayouts(storyDiagrams(model.story));
  say("Adding the fonts");
  const fontCss = await themeFontCss().catch(() => "");
  const envelope: ExportEnvelope = {
    kind: "himyc-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: new Date().toISOString(),
    exportedBy: "reader",
    // the repository by its folder name, no costs: the file is for a teammate (D16.5)
    story: shareableStory(model.story),
    bundle: model.bundle,
    answers: opts.answers.filter((a) => a.storyId === model.story.id && a.status === "done"),
    theme: opts.theme,
    tokens,
    layouts,
  };
  say("Writing the file");
  const json = JSON.stringify(envelope);
  const gzip = json.length > EXPORT_COMPRESS_ABOVE && typeof CompressionStream !== "undefined";
  const html = fillExportTemplate(template, {
    data: gzip ? await gzipBase64(json) : json,
    encoding: gzip ? "gzip-base64" : "json",
    title: `${model.story.meta.title} — How I Met Your Change`,
    theme: opts.theme,
    ...(fontCss ? { fontCss } : {}),
  });
  return new Blob([html], { type: "text/html;charset=utf-8" });
}

/** `{story, bundle}`, as `himyc <input> --out` writes it. */
export function storyData(model: StoryModel): Blob {
  return new Blob([JSON.stringify({ story: model.story, bundle: model.bundle }, null, 2)], {
    type: "application/json",
  });
}

/** Saves a file through the browser's download. */
export function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  a.hidden = true;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
