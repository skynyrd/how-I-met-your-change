import type { Block, Concept, DiffLine, Hunk, ResolvedRef } from "@himyc/schema";
import type { StoryModel } from "../data/model";

/**
 * The stepper's model (pure): one step per chapter; each code step shows the
 * change as git-diff blocks (before | after) and a walkthrough of numbered
 * notes anchored to lines, numbered in reading order — top to bottom through
 * the blocks as displayed, so "next note" walks down the page. Every changed
 * block carries at least one note: a block nothing else explains gets the
 * one-line summary of its change, or — when the change has none — a plain
 * statement of what changed where.
 */

export type StepKind = "problem" | "solution" | "concept" | "synthesis" | "other";

export interface Note {
  /** 1-based position in the step's walkthrough (reading order). */
  n: number;
  lineId: string;
  side: "old" | "new";
  /** RichText (may contain {{ref}}, {{claim}}, {{concept}} tokens). */
  text: string;
  /**
   * annotation: the model's walkthrough; prose: a paragraph that cites this
   * code; summary: the change's own one-line summary (story.classification),
   * for a block nothing else explains — or, without one, the counts and the
   * file ("Not summarised: +6 −2 lines in `LunchMenuService.kt`.").
   */
  source: "annotation" | "prose" | "summary";
  /** The block the note's line is shown in. */
  blockKey: string;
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

/** One line of a unified diff, with both line numbers. */
export interface Line {
  id: string;
  oldNo?: number;
  newNo?: number;
  text: string;
  kind: "add" | "del" | "context";
}

export interface DiffBlock {
  key: string;
  fileId: string;
  path: string;
  language: string;
  header: string;
  /** Unchanged code the model read for context (one column). */
  context: boolean;
  /** Split view: before | after. */
  rows: Row[];
  /** Unified view: the lines in diff order. */
  lines: Line[];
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

type Draft = Omit<Note, "n" | "blockKey">;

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
  readonly notes: Draft[] = [];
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
    // blocks follow the walkthrough (the hunk of the model's first note first), then git's order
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
        lines: h.lines.map((l) => ({
          id: l.id,
          text: l.text,
          kind: l.kind,
          ...(l.oldNo !== undefined ? { oldNo: l.oldNo } : {}),
          ...(l.newNo !== undefined ? { newNo: l.newNo } : {}),
        })),
        emphasis: this.emphasis,
      };
    });
    for (const r of this.contextRefs) {
      const lines = this.m.linesOf(r);
      blocks.push({
        key: `ctx-${r.ref.id}`,
        fileId: r.ref.fileId,
        path: r.path,
        language: languageOfPath(r.path),
        header: `unchanged · lines ${r.startLine}–${r.endLine}`,
        context: true,
        rows: lines.map((l) => ({ right: { id: l.id, no: l.no, text: l.text, kind: "context" } })),
        lines: lines.map((l) => ({ id: l.id, newNo: l.no, text: l.text, kind: "context" })),
        emphasis: this.emphasis,
      });
    }
    const at = displayOrder(blocks);
    // one note per line (later ones merge in), on lines that are on screen
    const seen = new Map<string, Omit<Note, "n">>();
    for (const n of this.notes) {
      const where = at.get(n.lineId);
      if (!where) continue;
      const prev = seen.get(n.lineId);
      if (prev) prev.text = `${prev.text}\n\n${n.text}`;
      else seen.set(n.lineId, { ...n, blockKey: where.block });
    }
    const drafts = [...seen.values()];
    drafts.push(...summaryNotes(this.m, blocks, drafts));
    const notes = drafts
      .sort((a, b) => at.get(a.lineId)!.pos - at.get(b.lineId)!.pos)
      .map((n, i) => ({ ...n, n: i + 1 }));
    return { ...base, blocks, notes, prose: this.prose };
  }
}

/**
 * Where each line is displayed: its block and a sortable position (block,
 * then row of the split view; on a shared row the before side comes first,
 * left to right — as in the unified view, where a removed line sits above
 * the line that replaces it).
 */
export function displayOrder(blocks: DiffBlock[]): Map<string, { block: string; pos: number }> {
  const at = new Map<string, { block: string; pos: number }>();
  let pos = 0;
  for (const b of blocks)
    for (const row of b.rows) {
      for (const c of [row.left, row.right])
        if (c && !at.has(c.id)) at.set(c.id, { block: b.key, pos: pos++ });
    }
  return at;
}

/**
 * The line a note about some changed lines sits on: the first non-blank line
 * they add (after side); when they add only blank lines, the first non-blank
 * line they remove (before side); failing both, the first changed line.
 */
function noteAnchor(changed: Line[]): Line | undefined {
  const filled = (l: Line) => l.text.trim() !== "";
  return (
    changed.find((l) => l.kind === "add" && filled(l)) ??
    changed.find((l) => l.kind === "del" && filled(l)) ??
    changed.find((l) => l.kind === "add") ??
    changed[0]
  );
}

/** Longest fallback note (a long file name is shortened to fit). */
export const FALLBACK_MAX = 120;

/**
 * The note for a changed block nothing explains and no summary covers:
 * facts only — the counts and the file, never a guess at the meaning.
 */
export function fallbackNote(block: DiffBlock): string {
  const adds = block.lines.filter((l) => l.kind === "add").length;
  const dels = block.lines.filter((l) => l.kind === "del").length;
  const counts = [adds ? `+${adds}` : "", dels ? `−${dels}` : ""].filter(Boolean).join(" ");
  const lines = adds + dels === 1 ? "line" : "lines";
  const head = `Not summarised: ${counts} ${lines} in \``;
  const tail = "`.";
  let name = block.path.slice(block.path.lastIndexOf("/") + 1);
  const room = FALLBACK_MAX - head.length - tail.length;
  if (name.length > room) name = `${name.slice(0, room - 1)}…`;
  return `${head}${name}${tail}`;
}

/**
 * A note for every changed block nothing explains yet: the one-line summary
 * of each change unit in it (story.classification), anchored on the unit's
 * first non-blank changed line in the block (`noteAnchor`). A changed block
 * that still has no note — its changes carry no summary — gets a factual
 * one (`fallbackNote`).
 */
export function summaryNotes(
  m: StoryModel,
  blocks: DiffBlock[],
  existing: Omit<Note, "n">[],
): Omit<Note, "n">[] {
  const out: Omit<Note, "n">[] = [];
  const explained = new Set(existing.map((n) => n.blockKey));
  for (const b of blocks) {
    if (b.context || explained.has(b.key)) continue;
    const said = new Set<string>();
    // one note per line: two changes anchored on the same line share it
    const onLine = new Map<string, Omit<Note, "n">>();
    const add = (anchor: Line, text: string) => {
      const shared = onLine.get(anchor.id);
      if (shared) {
        shared.text = `${shared.text}\n\n${text}`;
        return;
      }
      const note: Omit<Note, "n"> = {
        lineId: anchor.id,
        side: anchor.kind === "del" ? "old" : "new",
        text,
        source: "summary",
        blockKey: b.key,
      };
      onLine.set(anchor.id, note);
      out.push(note);
    };
    for (const u of m.bundle.inventory.units) {
      if (!u.hunkIds.includes(b.key)) continue;
      const summary = m.story.classification[u.id]?.summary.trim();
      if (!summary || said.has(summary)) continue;
      const mine = new Set(u.lineIds);
      const anchor = noteAnchor(
        b.lines.filter((l) => l.kind !== "context" && (!mine.size || mine.has(l.id))),
      );
      if (!anchor) continue;
      said.add(summary);
      add(anchor, summary);
    }
    if (onLine.size) continue;
    const anchor = noteAnchor(b.lines.filter((l) => l.kind !== "context"));
    if (anchor) add(anchor, fallbackNote(b));
  }
  return out;
}

const EXT_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  jsx: "jsx",
  py: "python",
  go: "go",
  rs: "rust",
  java: "java",
  kt: "kotlin",
  kts: "kotlin",
  dart: "dart",
  swift: "swift",
  rb: "ruby",
  proto: "proto",
  sql: "sql",
};

/** A Shiki language id from a path (unchanged context files carry none). */
export function languageOfPath(path: string): string {
  return EXT_LANGUAGE[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "";
}

/** At most `max` characters, cut at a word boundary ("…" included). */
export function short(s: string, max = 40): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  // the last whole word that fits (a word ending right at the cut counts)
  const space = s[max - 1] === " " ? cut.length : cut.lastIndexOf(" ");
  const words = space > max / 3 ? cut.slice(0, space) : cut;
  return `${words.replace(/[\s,;:.·–—-]+$/, "")}…`;
}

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
