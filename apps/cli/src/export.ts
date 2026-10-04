// `himyc export` (Epic 16): a story from the library, a `--out` JSON file or an
// exported page, written as an offline page, Markdown or JSON.
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  buildEnvelope,
  privacySummary,
  renderExportHtml,
  storyJson,
  storyToMarkdown,
} from "@himyc/export";
import {
  type Answer,
  ChangeStory,
  DiffBundle,
  EngineError,
  ExportEnvelope,
  exportFileName,
  readExportData,
} from "@himyc/schema";
import type { Store } from "@himyc/store";

export const EXPORT_HELP = `Usage
  himyc export <story id | story.json | story.html> [--format html|md|json] [-o <file>]

  html   one self-contained page that opens offline in any browser (default)
  md     the story as Markdown, e.g. for a pull request description
  json   {story, bundle}, as --out writes it

Options
  -o, --output <file>   where to write (default: <repo>-<change>-story.<format>; - for stdout)
  --format <format>     html, md or json (default: from the output's extension, else html)
  --no-qa               leave out saved questions and answers

Pages made here have no precomputed syntax highlighting (code shows plain) and
lay diagrams out simply; Export → Offline page in the reader includes both.
`;

const FORMATS = ["html", "md", "json"] as const;
type Format = (typeof FORMATS)[number];

interface Loaded {
  story: ChangeStory;
  bundle: DiffBundle;
  answers: Answer[];
}

function load(store: Store, target: string): Loaded {
  if (/^[0-9a-f]{16}$/.test(target)) {
    const saved = store.loadStory(target);
    if (saved) return { ...saved, answers: store.answers<Answer>(target) };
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

export function exportCommand(
  store: Store,
  args: { target: string | undefined; format?: string; output?: string; qa: boolean },
  /** The offline reader template, built on demand (apps/web dist/export/reader.html). */
  template: () => string | undefined,
): number {
  if (!args.target) {
    process.stderr.write(EXPORT_HELP);
    return 1;
  }
  const fromExt = args.output && args.output !== "-" ? extname(args.output).slice(1) : "";
  const format = (args.format ??
    (FORMATS.includes(fromExt as Format) ? fromExt : "html")) as Format;
  if (!FORMATS.includes(format))
    throw new EngineError("INPUT_INVALID", `Unknown export format: ${args.format}`, {
      hint: "Use --format html, md or json.",
    });
  const { story, bundle, answers: all } = load(store, args.target);
  const answers = args.qa ? all.filter((a) => a.status === "done") : [];

  let out: string;
  if (format === "md") out = storyToMarkdown(story, bundle, { answers });
  else if (format === "json") out = storyJson(story, bundle);
  else {
    const file = template();
    if (!file || !existsSync(file))
      throw new EngineError("INPUT_INVALID", "The offline reader isn't built yet", {
        hint: "Run `pnpm build:web`, then export again.",
      });
    const envelope = buildEnvelope({ story, bundle, answers, exportedBy: "cli" });
    out = renderExportHtml(readFileSync(file, "utf8"), envelope);
  }

  const dest = args.output ?? exportFileName(story.source, format);
  if (dest === "-") process.stdout.write(out);
  else writeFileSync(dest, out);
  const kb = Math.max(1, Math.round(Buffer.byteLength(out) / 1024));
  const lines =
    format === "md"
      ? [
          "The Markdown includes the code each step explains.",
          privacySummary({ story, bundle, answers })[1]!,
        ]
      : privacySummary({ story, bundle, answers });
  process.stderr.write(
    `${dest === "-" ? "" : `Wrote ${dest} (${kb} KB)\n`}${lines.map((l) => `  ${l}`).join("\n")}\n`,
  );
  return 0;
}
