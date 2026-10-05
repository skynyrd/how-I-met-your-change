// `himyc export` (Epic 16): a story from the library, a `--out` JSON file or an
// exported page, written as an offline page, Markdown or JSON.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  buildEnvelope,
  houseFontCss,
  markdownInfo,
  renderExportHtml,
  storyJson,
} from "@himyc/export";
import {
  type Answer,
  ChangeStory,
  DiffBundle,
  describeExportChange,
  describeExportRepo,
  EngineError,
  ExportEnvelope,
  type ExportFormat,
  exportAlsoText,
  exportCodeText,
  exportFileName,
  markdownFitText,
  readExportData,
} from "@himyc/schema";
import type { Store } from "@himyc/store";

export const EXPORT_HELP = `Usage
  himyc export <story id | story.json | story.html> [--format html|md|json] [-o <file>]

  html   one self-contained page that opens offline in any browser (default)
  md     the story as Markdown for a pull request description: it is shortened,
         step by step, to fit GitHub's 65,536 characters
  json   {story, bundle}, as --out writes it

A story id comes from \`himyc ls\`; its first few characters are enough when no
other story starts with them.

Options
  -o, --output <file>   where to write (default: named by the export file names of Settings,
                        <repo>-<change>-story.<format> unless you chose others; - for stdout)
  --format <format>     html, md or json (default: from the output's extension, else html)
  --no-qa               leave out saved questions and answers
  -y, --yes             write without asking first

It first prints what the file will contain, because anyone with the file can
read that code, and asks before writing when the terminal is interactive.

Pages made here embed the house fonts (Paper and Ink) but have no precomputed
syntax highlighting (code shows plain) and lay diagrams out simply;
Export → Offline page in the reader includes both.
`;

const FORMATS = ["html", "md", "json"] as const satisfies readonly ExportFormat[];

const KIND: Record<ExportFormat, string> = {
  html: "an offline page",
  md: "Markdown",
  json: "the story data",
};

interface Loaded {
  story: ChangeStory;
  bundle: DiffBundle;
  answers: Answer[];
}

/** A story id from `himyc ls`, or the first characters of exactly one. */
export function libraryId(store: Store, target: string): string | null {
  if (!/^[0-9a-f]{4,16}$/i.test(target)) return null;
  const want = target.toLowerCase();
  const ids = store
    .listStories()
    .map((s) => s.id)
    .filter((id) => id.startsWith(want));
  if (ids.length > 1)
    throw new EngineError(
      "INPUT_INVALID",
      `“${target}” starts ${ids.length.toLocaleString("en")} stories`,
      {
        hint: `Give more of the id: ${ids.slice(0, 4).join(", ")}${ids.length > 4 ? ", …" : ""}`,
      },
    );
  return ids[0] ?? null;
}

function load(store: Store, target: string): Loaded {
  const id = existsSync(target) ? null : libraryId(store, target);
  if (id) {
    const saved = store.loadStory(id);
    if (saved) return { ...saved, answers: store.answers<Answer>(id) };
  }
  if (!existsSync(target) || !statSync(target).isFile())
    throw new EngineError(
      "INPUT_INVALID",
      `No story “${target}” in your library, and no such file`,
      {
        hint: "`himyc ls` lists your stories; a file can be a --out JSON or an exported page.",
      },
    );
  const text = readFileSync(target, "utf8");
  try {
    if (/\.html?$/i.test(target)) {
      const data = readExportData(text);
      if (!data) throw new Error("no story data");
      const json =
        data.encoding === "json"
          ? data.data
          : gunzipSync(Buffer.from(data.data, "base64")).toString("utf8");
      const env = ExportEnvelope.parse(JSON.parse(json));
      return { story: env.story, bundle: env.bundle, answers: env.answers };
    }
    const raw = JSON.parse(text) as { story?: unknown; bundle?: unknown };
    return {
      story: ChangeStory.parse(raw.story),
      bundle: DiffBundle.parse(raw.bundle),
      answers: [],
    };
  } catch (e) {
    throw new EngineError("INPUT_INVALID", `${target} doesn't hold a story himyc can read`, {
      hint: "Expected {story, bundle} JSON (from --out or export) or a page exported by himyc.",
      cause: e,
    });
  }
}

/** "58 KB", "1.2 MB": as the reader's "Downloading …" line says it. */
export function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

const plural = (n: number, word: string) =>
  `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

/** The privacy summary (D16.5), as the reader's export dialog shows it. */
function summary(
  loaded: Loaded,
  format: ExportFormat,
  answers: Answer[],
  extra: [string, string][],
): string[] {
  const { story, bundle } = loaded;
  const done = loaded.answers.filter((a) => a.status === "done").length;
  const rows: [string, string][] = [
    ["Repository", describeExportRepo(story.source)],
    ["Change", `${describeExportChange(story)} · ${story.meta.title}`],
    ["Code", exportCodeText(bundle, format)],
  ];
  if (format === "json") {
    rows.push(["Questions", "Saved questions are not included"]);
    const also = exportAlsoText(story);
    if (also) rows.push(["Also", also]);
  } else
    rows.push([
      "Questions",
      answers.length
        ? `${plural(answers.length, "saved question")} with ${answers.length === 1 ? "its answer" : "their answers"} (--no-qa leaves them out)`
        : done
          ? "Saved questions are left out (--no-qa)"
          : "No saved questions",
    ]);
  rows.push(...extra);
  const width = Math.max(...rows.map(([k]) => k.length));
  return [
    ...rows.map(([k, v]) => `  ${k.padEnd(width)}  ${v}`),
    "  Anyone with this file can read this code.",
  ];
}

export interface ExportEnv {
  /** The built reader (apps/web dist), built on demand; undefined when it can't be. */
  webRoot: () => string | undefined;
  /** Asks a yes/no question; null when the terminal isn't interactive. */
  confirm: ((question: string) => Promise<boolean>) | null;
}

export async function exportCommand(
  store: Store,
  args: { target: string | undefined; format?: string; output?: string; qa: boolean; yes: boolean },
  env: ExportEnv,
): Promise<number> {
  if (!args.target) {
    process.stderr.write(EXPORT_HELP);
    return 1;
  }
  const toFile = args.output && args.output !== "-" ? args.output : undefined;
  const fromExt = toFile ? extname(toFile).slice(1).toLowerCase() : "";
  const format = (args.format ??
    (FORMATS.includes(fromExt as ExportFormat) ? fromExt : "html")) as ExportFormat;
  if (!FORMATS.includes(format))
    throw new EngineError("INPUT_INVALID", `Unknown export format: ${args.format}`, {
      hint: "Use --format html, md or json.",
    });
  const loaded = load(store, args.target);
  const { story, bundle } = loaded;
  const answers = args.qa ? loaded.answers.filter((a) => a.status === "done") : [];

  let out: string;
  const extra: [string, string][] = [];
  if (format === "md") {
    const info = markdownInfo(story, bundle, { answers });
    out = info.markdown;
    extra.push(["Length", markdownFitText(info.length)]);
  } else if (format === "json") out = storyJson(story, bundle);
  else {
    const root = env.webRoot();
    const file = root ? join(root, "export", "reader.html") : undefined;
    if (!root || !file || !existsSync(file))
      throw new EngineError("INPUT_INVALID", "The offline reader isn't built yet", {
        hint: "Run `pnpm build:web`, then export again.",
      });
    const envelope = buildEnvelope({ story, bundle, answers, exportedBy: "cli" });
    const fontCss = houseFontCss(root);
    out = renderExportHtml(readFileSync(file, "utf8"), envelope, fontCss ? { fontCss } : {});
  }

  const dest = args.output ?? exportFileName(story, format, store.exportName());
  const size = fileSize(Buffer.byteLength(out));
  extra.push(["File", dest === "-" ? `standard output (${size})` : `${dest} (${size})`]);
  const lines = [`Exporting ${KIND[format]}:`, ...summary(loaded, format, answers, extra)];
  if (toFile && fromExt && fromExt !== format)
    lines.push(`  ! ${toFile} ends in .${fromExt}, but the file is ${KIND[format]} (${format}).`);
  process.stderr.write(`${lines.join("\n")}\n`);

  if (!args.yes && env.confirm && !(await env.confirm("Write it? [y/N] "))) {
    process.stderr.write("Nothing was written.\n");
    return 1;
  }
  if (dest === "-") process.stdout.write(out);
  else {
    writeFileSync(dest, out);
    process.stderr.write(`Wrote ${dest}\n`);
  }
  return 0;
}
