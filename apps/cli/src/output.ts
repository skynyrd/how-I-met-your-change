import type { PipelineEvent } from "@himyc/pipeline";
import {
  type ChangeInventory,
  type ChangeStory,
  describeSource,
  type EgressPreview,
  highestEffort,
  type LibraryItem,
  modelLabel,
  richTextToPlain,
  type StageRecord,
  sentToText,
} from "@himyc/schema";
import { usageLine } from "./usage";

const tty = process.stderr.isTTY && !process.env.NO_COLOR;
const dim = (s: string) => (tty ? `\x1b[2m${s}\x1b[22m` : s);
const bold = (s: string) =>
  process.stdout.isTTY && !process.env.NO_COLOR ? `\x1b[1m${s}\x1b[22m` : s;
const mark = (s: string) => (tty ? `\x1b[38;5;202m${s}\x1b[39m` : s);

const STAGE_TEXT: Record<string, string> = {
  pretriage: "Setting aside mechanical changes",
  triage: "Reading every change and sorting what matters",
  investigate: "Looking around the repository",
  structure: "Finding the concepts and the order to teach them",
  narrative: "Writing the problem and the solution",
  present: "Writing each step",
  synthesis: "Putting it all together",
  assemble: "Checking every reference",
};

/** Typographic progress on stderr (Epic 15 "waiting is part of the story"). */
export class StageNarrator {
  private readonly started = Date.now();
  private status = false;
  private lastSilent = "";
  /** The model each stage was answered by, as Claude Code reported it. */
  private readonly models = new Map<string, string>();
  constructor(private readonly out: NodeJS.WriteStream) {}

  /** Clear the live status line before printing a permanent one. */
  private write(s: string) {
    if (this.status) {
      this.out.write("\r\x1b[2K");
      this.status = false;
    }
    this.out.write(s);
  }

  line(s: string) {
    this.write(`${s}\n`);
  }
  warn(s: string) {
    this.write(`${mark("!")} ${s}\n`);
  }
  progress(phase: string, detail?: string) {
    this.write(dim(`  ${phase}${detail ? ` ${detail}` : ""}…\n`));
  }

  /** One live line: a bar (when countable) and what Claude is doing now. */
  private live(e: Extract<PipelineEvent, { type: "progress" }>) {
    if (!this.out.isTTY) {
      // without a terminal, only say something when Claude goes quiet
      if (e.activity === "silent" && e.summary !== this.lastSilent) {
        this.lastSilent = e.summary;
        this.write(`${mark("!")} ${e.summary}\n`);
      }
      return;
    }
    const width = Math.max(20, (this.out.columns ?? 80) - 2);
    const bar =
      e.fraction !== undefined
        ? `${"█".repeat(Math.round(e.fraction * 12)).padEnd(12, "░")} ${String(Math.round(e.fraction * 100)).padStart(3)}% `
        : "";
    const secs = `${Math.round(e.elapsedMs / 1000)}s`;
    // name the model unless the summary already does ("Opus 5.5 is thinking · 12s")
    const model = e.model ? modelLabel(e.model) : "";
    const text = `  ${bar}${e.summary}${model && !e.summary.includes(model) ? ` · ${model}` : ""} · ${secs}`;
    this.out.write(`\r\x1b[2K${dim(text.length > width ? `${text.slice(0, width - 1)}…` : text)}`);
    this.status = true;
  }

  event(e: PipelineEvent) {
    switch (e.type) {
      case "stage": {
        const text = STAGE_TEXT[e.stage] ?? e.stage;
        const model = this.models.get(e.stage);
        if (e.status === "start")
          this.write(`${mark("◦")} ${text}${e.detail ? dim(` · ${e.detail}`) : ""}\n`);
        else if (e.status === "done" && (e.detail || model))
          this.write(
            dim(`  ${e.detail ? `${e.detail}${model ? ` · ${model}` : ""}` : `by ${model}`}\n`),
          );
        else if (e.status === "skipped")
          this.write(dim(`  ${text} — skipped (${e.detail ?? "not needed"})\n`));
        else if (e.status === "failed") this.write(`${mark("!")} ${text} — failed\n`);
        break;
      }
      case "tool": {
        const a = e.call.args as { path?: string; pattern?: string; name?: string; side?: string };
        const what = a.path ?? a.name ?? a.pattern ?? "";
        this.write(
          dim(
            `    ${e.call.tool.replace("_", " ")} ${what}${a.side ? ` (${a.side})` : ""}${e.call.error ? ` — ${e.call.error}` : ""}\n`,
          ),
        );
        break;
      }
      case "progress":
        if (e.model) this.models.set(e.stage, modelLabel(e.model));
        this.live(e);
        break;
      case "warning":
        this.warn(e.message);
        break;
      default:
        break;
    }
  }

  done() {
    this.write(dim(`  finished in ${Math.round((Date.now() - this.started) / 1000)}s\n\n`));
  }
}

const plain = (s: string | undefined) =>
  richTextToPlain((s ?? "").replace(/\{\{(ref|claim|concept):[^}]+\}\}/g, "")).replace(
    /\s+([.,;:])/g,
    "$1",
  );

function wrap(text: string, width = 76, indent = "  "): string {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if ((cur + w).length > width) {
      lines.push(cur.trimEnd());
      cur = "";
    }
    cur += `${w} `;
  }
  if (cur.trim()) lines.push(cur.trimEnd());
  return lines.map((l) => indent + l).join("\n");
}

/** A readable text rendering of the story until the UI exists (M2). */
export function renderSummary(story: ChangeStory, dir: string, inv: ChangeInventory): string {
  const out: string[] = [];
  out.push(bold(story.headline), dim(`${describeSource(story.source)} · ${story.meta.title}`), "");
  if (story.problem) {
    out.push(
      bold("01  The problem"),
      wrap(story.problem.headline),
      // the first paragraph says who; the user flow under it is for the reader
      wrap(dim(`Affected: ${plain(story.problem.affected.split(/\n\s*\n/)[0])}`)),
    );
    if (story.problem.evidenceSummary === "undocumented")
      out.push(
        wrap(dim("(The change doesn't state its motivation; this is inferred from the code.)")),
      );
    out.push("");
  }
  if (story.solution)
    out.push(
      bold("02  The solution"),
      wrap(story.solution.headline),
      wrap(dim(plain(story.solution.whyItWorks))),
      "",
    );
  story.teachingOrder.forEach((cid, i) => {
    const c = story.concepts.find((x) => x.id === cid)!;
    out.push(bold(`${String(i + 3).padStart(2, "0")}  ${c.title}`), wrap(c.thesis));
    const files = new Set(
      c.refs.map(
        (r) =>
          inv.files.find((f) => f.id === r.fileId)?.path ??
          story.contextFiles.find((f) => f.id === r.fileId)?.path,
      ),
    );
    if (files.size) out.push(wrap(dim([...files].filter(Boolean).join(" · "))));
    if (c.bridge.next) out.push(wrap(dim(`→ ${c.bridge.next}`)));
    out.push("");
  });
  if (story.synthesis)
    out.push(bold("How it fits together"), wrap(plain(story.synthesis.summary)), "");
  const otherFiles = new Set(
    story.otherChanges.flatMap((g) =>
      g.unitIds.map((u) => inv.units.find((x) => x.id === u)!.fileId),
    ),
  );
  const otherLines = story.otherChanges.reduce(
    (a, g) => a + g.stats.additions + g.stats.deletions,
    0,
  );
  out.push(
    bold("Other changes"),
    dim(
      `  ${otherFiles.size} file${otherFiles.size === 1 ? "" : "s"} · ${otherLines} lines not part of the main story`,
    ),
  );
  for (const g of story.otherChanges) out.push(`  • ${g.label} ${dim(`— ${g.reason}`)}`);
  if (story.otherChanges.length === 0)
    out.push("  Everything in this change is part of the story.");
  out.push("");
  if (story.warnings.length) {
    out.push(bold("Notes"));
    for (const w of story.warnings) out.push(`  ${mark("!")} ${w.message}`);
    out.push("");
  }
  const cost = story.provenance.stages.reduce((a, s) => a + (s.costUsd ?? 0), 0);
  const calls = story.provenance.stages.filter((s) => !s.cached).length;
  const byline = writtenBy(story.provenance.stages);
  const used = usageLine(story);
  out.push(
    dim(
      `${story.status} · ${calls} model call${calls === 1 ? "" : "s"}${cost ? ` · ~$${cost.toFixed(2)} of plan usage (estimate)` : ""}${story.contextFiles.length ? ` · read ${story.contextFiles.length} extra file${story.contextFiles.length === 1 ? "" : "s"}` : ""}`,
    ),
    ...(used ? [dim(`${used} · details: himyc usage ${story.id.slice(0, 8)}`)] : []),
    ...(byline ? [dim(byline)] : []),
    dim(`saved to ${dir}`),
    "",
  );
  return out.join("\n");
}

/** "Written by Opus 5.5 at xhigh · sorted by Haiku 4.5", from the stage records. */
export function writtenBy(stages: StageRecord[]): string {
  const sorting = (s: StageRecord) => /^(triage|classify)\b/.test(s.name);
  const who = (group: StageRecord[]) => {
    if (!group.length) return "";
    const names = [...new Set(group.map((s) => modelLabel(s.servedModel ?? s.model)))];
    // the chosen effort: narrow calls run capped below it
    const effort = highestEffort(group.map((s) => s.effort));
    return `${names.join(" and ")}${effort ? ` at ${effort}` : ""}`;
  };
  const writer = who(stages.filter((s) => !sorting(s)));
  const sorter = who(stages.filter(sorting));
  return [writer && `Written by ${writer}`, sorter && `sorted by ${sorter}`]
    .filter(Boolean)
    .join(" · ")
    .replace(/^sorted/, "Sorted");
}

/** The egress preview shown before consent (Epic 13 D13.1). */
export function renderPreview(p: EgressPreview, opts: { allowLarge?: boolean } = {}): string {
  const plural = (n: number, w: string) => `${n.toLocaleString("en")} ${w}${n === 1 ? "" : "s"}`;
  const models = sentToText(p.models ?? []);
  const big = p.changedLines !== undefined && !!p.lineLimit && p.changedLines > p.lineLimit;
  return [
    "",
    `This story will send code to ${p.recipient} through your Claude Code.`,
    ...(p.change
      ? [`  Change         ${p.change.label}${p.change.subject ? ` · ${p.change.subject}` : ""}`]
      : []),
    ...(models.length ? [`  Sent to        ${models.join("; ")}`] : []),
    `  Repository     ${p.repo}`,
    `  Code included  ${plural(p.files, "file")} · ~${p.diffKb} KB of diff, plus surrounding code`,
    ...(p.changedLines !== undefined
      ? [
          `  Size           ${plural(p.changedLines, "changed line")} to read, mechanical changes set aside`,
        ]
      : []),
    ...(big
      ? [
          opts.allowLarge
            ? `                 More than the ${p.lineLimit!.toLocaleString("en")} stories work best with; told anyway (--allow-large).`
            : `                 More than the ${p.lineLimit!.toLocaleString("en")} stories work best with: the run stops before any model reads it. Add --allow-large to tell it anyway.`,
        ]
      : []),
    `  Also included  ${p.alsoIncluded.join(", ") || "nothing else"}`,
    p.investigation.enabled
      ? `  Investigation  the model may read up to ${p.investigation.maxCalls} more files (read-only); they're listed afterwards`
      : "  Investigation  off (diff only)",
    ...(p.neverSent
      ? [`  Never sent     ${plural(p.neverSent, "generated/lock/vendored/binary file")}`]
      : []),
    ...(p.testsSetAside
      ? [
          `  Tests          ${plural(p.testsSetAside, "test file")} not sent or explained (himyc settings --explain-tests on)`,
        ]
      : []),
    `  Billing        ${p.billing}`,
    `  Data policy    ${p.policy}`,
    "",
  ].join("\n");
}

/**
 * `himyc ls`: one story per line, newest first, with what tells stories
 * apart: the repository, the change and the models (with versions).
 *
 *   4569aae214f14d3f  2026-10-04 16:07  catalog-api  commit 846ef92  Opus 5.5 · Haiku 4.5  complete  The …
 */
export function renderList(items: LibraryItem[]): string {
  if (!items.length)
    return "No stories yet. Tell one with: himyc <pull request, commit or range>\n";
  // two repositories of the same name are told apart by their parent folder
  const fulls = new Map<string, Set<string>>();
  for (const s of items)
    if (s.repo) fulls.set(s.repo.name, (fulls.get(s.repo.name) ?? new Set()).add(s.repo.full));
  const repoName = (r: LibraryItem["repo"]) => {
    if (!r) return "";
    const parent = r.full.split(/[\\/]/).filter(Boolean).at(-2);
    const name = fulls.get(r.name)!.size > 1 && parent ? `${parent}/${r.name}` : r.name;
    return name.length > 32 ? `${name.slice(0, 31)}…` : name;
  };
  const rows = items.map((s) => [
    s.id,
    s.generatedAt.slice(0, 16).replace("T", " "),
    repoName(s.repo),
    s.sourceLabel ?? "",
    [...new Set((s.models ?? []).map((m) => m.label))].join(" · "),
    s.status,
    s.title.replace(/`/g, ""),
  ]);
  const widths = rows[0]!.map((_, c) =>
    c === rows[0]!.length - 1 ? 0 : Math.max(...rows.map((r) => r[c]!.length)),
  );
  return `${rows
    .map((r) =>
      r
        .map((cell, c) => (widths[c] ? cell.padEnd(widths[c]!) : cell))
        .filter((cell, c) => widths[c] !== 0 || cell)
        .join("  ")
        .trimEnd(),
    )
    .join("\n")}\n`;
}
