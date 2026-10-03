import type { PipelineEvent } from "@himyc/pipeline";
import {
  type ChangeInventory,
  type ChangeStory,
  describeSource,
  type EgressPreview,
  richTextToPlain,
} from "@himyc/schema";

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
  constructor(private readonly out: NodeJS.WriteStream) {}

  line(s: string) {
    this.out.write(`${s}\n`);
  }
  warn(s: string) {
    this.out.write(`${mark("!")} ${s}\n`);
  }
  progress(phase: string, detail?: string) {
    this.out.write(dim(`  ${phase}${detail ? ` ${detail}` : ""}…\n`));
  }

  event(e: PipelineEvent) {
    switch (e.type) {
      case "stage": {
        const text = STAGE_TEXT[e.stage] ?? e.stage;
        if (e.status === "start")
          this.out.write(`${mark("◦")} ${text}${e.detail ? dim(` · ${e.detail}`) : ""}\n`);
        else if (e.status === "done" && e.detail) this.out.write(dim(`  ${e.detail}\n`));
        else if (e.status === "skipped")
          this.out.write(dim(`  ${text} — skipped (${e.detail ?? "not needed"})\n`));
        else if (e.status === "failed") this.out.write(`${mark("!")} ${text} — failed\n`);
        break;
      }
      case "tool": {
        const a = e.call.args as { path?: string; pattern?: string; name?: string; side?: string };
        const what = a.path ?? a.name ?? a.pattern ?? "";
        this.out.write(
          dim(
            `    ${e.call.tool.replace("_", " ")} ${what}${a.side ? ` (${a.side})` : ""}${e.call.error ? ` — ${e.call.error}` : ""}\n`,
          ),
        );
        break;
      }
      case "warning":
        this.warn(e.message);
        break;
      default:
        break;
    }
  }

  done() {
    this.out.write(dim(`  finished in ${Math.round((Date.now() - this.started) / 1000)}s\n\n`));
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
      wrap(dim(`Affected: ${plain(story.problem.affected)}`)),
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
  out.push(
    dim(
      `${story.status} · ${calls} model call${calls === 1 ? "" : "s"}${cost ? ` · ~$${cost.toFixed(2)} of plan usage (estimate)` : ""}${story.contextFiles.length ? ` · read ${story.contextFiles.length} extra file${story.contextFiles.length === 1 ? "" : "s"}` : ""}`,
    ),
    dim(`saved to ${dir}`),
    "",
  );
  return out.join("\n");
}

/** The egress preview shown before consent (Epic 13 D13.1). */
export function renderPreview(p: EgressPreview): string {
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return [
    "",
    `This story will send code to ${p.recipient} through your Claude Code.`,
    `  Repository     ${p.repo}`,
    `  Code included  ${plural(p.files, "file")} · ~${p.diffKb} KB of diff, plus surrounding code`,
    `  Also included  ${p.alsoIncluded.join(", ")}`,
    p.investigation.enabled
      ? `  Investigation  the model may read up to ${p.investigation.maxCalls} more files (read-only); they're listed afterwards`
      : "  Investigation  off (diff only)",
    ...(p.neverSent
      ? [`  Never sent     ${plural(p.neverSent, "generated/lock/vendored/binary file")}`]
      : []),
    `  Billing        ${p.billing}`,
    `  Data policy    ${p.policy}`,
    "",
  ].join("\n");
}
