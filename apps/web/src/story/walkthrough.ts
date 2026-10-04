import type { Block, Concept, DiffLine, Hunk, ResolvedRef } from "@himyc/schema";
import type { StoryModel } from "../data/model";

/**
 * The stepper's model (pure): one step per chapter; each code step shows the
 * change as git-diff blocks (before | after) and an ordered walkthrough of
 * numbered notes anchored to lines — tooltips on the after side.
 */

export type StepKind = "problem" | "solution" | "concept" | "synthesis" | "other";

export interface Note {
  /** 1-based position in the step's walkthrough. */
  n: number;
  lineId: string;
  side: "old" | "new";
  /** RichText (may contain {{ref}}, {{claim}}, {{concept}} tokens). */
  text: string;
  source: "annotation" | "prose";
}

export interface Cell {
  id: string;
  no?: number;
  text: string;
  kind: "add" | "del" | "context";
}

/** One row of a split diff: before on the left, after on the right. */
export interface Row {
  left?: Cell;
  right?: Cell;
}

export interface DiffBlock {
  key: string;
  fileId: string;
  path: string;
  language: string;
  header: string;
  /** Unchanged code the model read for context (one column). */
  context: boolean;
  rows: Row[];
  /** Line ids of the step's emphasis (highlighted). */
  emphasis: Set<string>;
}

export interface Step {
  id: string;
  kind: StepKind;
  numeral: string;
  kicker: string;
  title: string;
  /** Short label for the stepper. */
  label: string;
  concept?: Concept;
  blocks: DiffBlock[];
  notes: Note[];
  /** Prose that is not attached to a line (shown beside the code). */
  prose: Block[];
}

const REF_TOKEN = /\{\{ref:(R\d+)\}\}/g;
const refsIn = (text: string) => [...text.matchAll(REF_TOKEN)].map((m) => m[1]!);

/** Pairs a run of deletions with the following additions, like a split diff. */
export function splitRows(lines: DiffLine[]): Row[] {
  const rows: Row[] = [];
  let i = 0;
  const cell = (l: DiffLine, side: "old" | "new"): Cell => ({
    id: l.id,
    text: l.text,
    kind: l.kind,
    ...((side === "old" ? l.oldNo : l.newNo) !== undefined
      ? { no: (side === "old" ? l.oldNo : l.newNo)! }
      : {}),
  });
  while (i < lines.length) {
    const l = lines[i]!;
    if (l.kind === "context") {
      rows.push({ left: cell(l, "old"), right: cell(l, "new") });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === "del") dels.push(lines[i++]!);
    while (i < lines.length && lines[i]!.kind === "add") adds.push(lines[i++]!);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++)
      rows.push({
        ...(dels[k] ? { left: cell(dels[k]!, "old") } : {}),
        ...(adds[k] ? { right: cell(adds[k]!, "new") } : {}),
      });
  }
  return rows;
}

/** The line a ref's note should point at: an emphasized line, else its first change. */
function anchorOf(r: ResolvedRef): { lineId: string; side: "old" | "new" } | null {
  const side = r.side === "old" ? "old" : "new";
  const emph = r.emphasisLineIds[0];
  if (emph) return { lineId: emph, side };
  const changed = r.lines.find((l) => l.kind === (side === "old" ? "del" : "add"));
  const first = changed ?? r.lines[0];
  return first ? { lineId: first.id, side } : null;
}

class StepBuilder {
  private readonly hunkIds: string[] = [];
  private readonly contextRefs: ResolvedRef[] = [];
  private readonly emphasis = new Set<string>();
  readonly notes: Omit<Note, "n">[] = [];
  readonly prose: Block[] = [];

  constructor(private readonly m: StoryModel) {}

  addHunk(id: string) {
    if (!this.hunkIds.includes(id)) this.hunkIds.push(id);
  }

  addUnit(unitId: string) {
    const u = this.m.bundle.inventory.units.find((x) => x.id === unitId);
    for (const h of u?.hunkIds ?? []) this.addHunk(h);
  }

  /** Make sure a ref's code is on screen; returns its resolution. */
  addRef(refId: string): ResolvedRef | null {
    const r = this.m.resolve(refId);
    if (!r) return null;
    for (const id of r.emphasisLineIds) this.emphasis.add(id);
    if (r.isContext) {
      if (!this.contextRefs.some((x) => x.ref.id === r.ref.id)) this.contextRefs.push(r);
      return r;
    }
    const hunk = this.hunkOfLine(r.lines[0]?.id);
    if (hunk) this.addHunk(hunk.id);
    return r;
  }

  hunkOfLine(lineId: string | undefined): Hunk | undefined {
    if (!lineId) return undefined;
    const hunkId = lineId.split(".").slice(0, 2).join(".");
    return this.m.bundle.inventory.hunks.find((h) => h.id === hunkId);
  }

  /** Prose blocks citing code become notes at that code; the rest stays beside it. */
  addBody(blocks: Block[], asNotes: boolean) {
    for (const b of blocks) {
      const text = "text" in b && typeof b.text === "string" ? b.text : "";
      const cited = [...refsIn(text), ...("refs" in b && Array.isArray(b.refs) ? b.refs : [])];
      let anchored = false;
      for (const refId of cited) {
        const r = this.addRef(refId);
        if (!anchored && asNotes && r && text.trim() && b.type !== "diagram") {
          const a = anchorOf(r);
          if (a) {
            this.notes.push({ ...a, text, source: "prose" });
            anchored = true;
          }
        }
      }
      if (!anchored && b.type !== "excerpt") this.prose.push(b);
    }
  }

  addAnnotation(at: string, text: string) {
    const hunk = this.hunkOfLine(at);
    if (!hunk) return;
    this.addHunk(hunk.id);
    const line = hunk.lines.find((l) => l.id === at);
    this.notes.push({
      lineId: at,
      side: line?.kind === "del" ? "old" : "new",
      text,
      source: "annotation",
    });
  }

  build(base: Omit<Step, "blocks" | "notes" | "prose">): Step {
    const hunks = this.m.bundle.inventory.hunks;
    const files = this.m.bundle.inventory.files;
    // blocks follow the walkthrough (the hunk of note 1 first), then git's order
    const firstNote = (h: Hunk) => {
      const i = this.notes.findIndex((n) => n.lineId.startsWith(`${h.id}.`));
      return i === -1 ? Number.POSITIVE_INFINITY : i;
    };
    const ordered = this.hunkIds
      .map((id) => hunks.find((h) => h.id === id)!)
      .filter(Boolean)
      .sort((a, b) => firstNote(a) - firstNote(b) || hunks.indexOf(a) - hunks.indexOf(b));
    const blocks: DiffBlock[] = ordered.map((h) => {
      const f = files.find((x) => x.id === h.fileId)!;
      return {
        key: h.id,
        fileId: h.fileId,
        path: f.path,
        language: f.language ?? "",
        header: h.header,
        context: false,
        rows: splitRows(h.lines),
        emphasis: this.emphasis,
      };
    });
    for (const r of this.contextRefs) {
      const lines = this.m.linesOf(r);
      blocks.push({
        key: `ctx-${r.ref.id}`,
        fileId: r.ref.fileId,
        path: r.path,
        language: "",
        header: `unchanged · lines ${r.startLine}–${r.endLine}`,
        context: true,
        rows: lines.map((l) => ({ right: { id: l.id, no: l.no, text: l.text, kind: "context" } })),
        emphasis: this.emphasis,
      });
    }
    // notes keep walkthrough order; one note per line (later ones merge in)
    const seen = new Map<string, Omit<Note, "n">>();
    for (const n of this.notes) {
      const prev = seen.get(n.lineId);
      if (prev) prev.text = `${prev.text}\n\n${n.text}`;
      else seen.set(n.lineId, { ...n });
    }
    const notes = [...seen.values()].map((n, i) => ({ ...n, n: i + 1 }));
    return { ...base, blocks, notes, prose: this.prose };
  }
}

const short = (s: string, max = 28) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);

export function buildSteps(m: StoryModel): Step[] {
  const s = m.story;
  const steps: Step[] = [];
  for (const ch of m.chapters) {
    if (ch.kind === "title") continue;
    const base = {
      id: ch.id,
      kind: ch.kind as StepKind,
      numeral: ch.numeral,
      kicker: ch.kicker,
      title: ch.title,
      label: "",
      ...(ch.concept ? { concept: ch.concept } : {}),
    };
    const b = new StepBuilder(m);
    if (ch.kind === "problem" && s.problem) {
      b.addBody(s.problem.body, true);
      steps.push(b.build({ ...base, label: "The problem" }));
    } else if (ch.kind === "solution" && s.solution) {
      b.addBody(s.solution.body, true);
      steps.push(b.build({ ...base, label: "The solution" }));
    } else if (ch.kind === "concept" && ch.concept) {
      const c = ch.concept;
      for (const u of c.unitIds) b.addUnit(u);
      const annotations = c.presentation.annotations ?? [];
      // with a real walkthrough (≥ 2 notes) the prose stays beside the code
      const walkthrough = annotations.length >= 2;
      b.addBody(c.body, !walkthrough);
      for (const a of annotations) b.addAnnotation(a.at, a.text);
      steps.push(b.build({ ...base, label: short(c.title) }));
    } else if (ch.kind === "synthesis") {
      steps.push(b.build({ ...base, label: "Big picture" }));
    } else if (ch.kind === "other") {
      steps.push(b.build({ ...base, label: "Other changes" }));
    }
  }
  return steps;
}
