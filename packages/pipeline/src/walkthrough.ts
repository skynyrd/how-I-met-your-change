// The walkthrough of a step (Epic 07 S7 / Epic 09): the reader shows a
// concept's change as one diff block per hunk and the PRESENT notes as
// numbered tooltips. Every hunk on screen should have a note, in reading order.
import { detectLanguage, isCommentLine } from "@himyc/inventory";
import {
  type ChangeInventory,
  extractTokens,
  hunkOfLine,
  LIMITS,
  visibleLength,
} from "@himyc/schema";
import { PROMPT_BUDGETS } from "./prompts";
import type { PresentCall } from "./schemas";

export interface StepHunk {
  id: string;
  fileId: string;
  path: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  additions: number;
  deletions: number;
  /** Every changed line is a comment (or blank): the code explains itself, no note. */
  commentsOnly: boolean;
}

const commentCache = new WeakMap<ChangeInventory, Set<string>>();

/**
 * The changed lines that are comments or blank. Notes never sit on them: a
 * comment already explains itself, so a note explains the code instead.
 */
export function commentLines(inv: ChangeInventory): Set<string> {
  let out = commentCache.get(inv);
  if (out) return out;
  out = new Set();
  const lang = new Map(inv.files.map((f) => [f.id, detectLanguage(f.path)]));
  for (const h of inv.hunks)
    for (const l of h.lines)
      if (l.kind !== "context" && isCommentLine(l.text, lang.get(h.fileId))) out.add(l.id);
  commentCache.set(inv, out);
  return out;
}

/** The hunks of these units, in the order git shows them (the reader's default order). */
export function stepHunks(inv: ChangeInventory, unitIds: string[]): StepHunk[] {
  return describeHunks(
    inv,
    inv.units.filter((u) => unitIds.includes(u.id)).flatMap((u) => u.hunkIds),
  );
}

/** These hunks, described for a prompt, in the order git shows them. */
export function describeHunks(inv: ChangeInventory, hunkIds: Iterable<string>): StepHunk[] {
  const wanted = new Set(hunkIds);
  const files = new Map(inv.files.map((f) => [f.id, f.path]));
  const comments = commentLines(inv);
  return inv.hunks
    .filter((h) => wanted.has(h.id))
    .map((h) => ({
      id: h.id,
      fileId: h.fileId,
      path: files.get(h.fileId) ?? h.fileId,
      oldStart: h.oldStart,
      oldLines: h.oldLines,
      newStart: h.newStart,
      newLines: h.newLines,
      additions: h.lines.filter((l) => l.kind === "add").length,
      deletions: h.lines.filter((l) => l.kind === "del").length,
      commentsOnly: h.lines.every((l) => l.kind === "context" || comments.has(l.id)),
    }));
}

/**
 * The hunks of a packed <code> section (inventory's labelled format) that
 * show at least one changed line. A unit longer than the pack's line cap
 * prints later hunks as headers with every line omitted: the model can't
 * annotate those without inventing line ids, so they are not asked for.
 */
export function printedHunks(packed: string): Set<string> {
  const out = new Set<string>();
  let hunk: string | undefined;
  for (const line of packed.split("\n")) {
    if (line.startsWith("### ")) hunk = undefined;
    const h = /^@@ (F\d+\.H\d+)\s/.exec(line);
    if (h) hunk = h[1];
    // "L3    + text": the local id padded to 5, a space, then the mark
    const l = /^(L\d+) /.exec(line);
    const mark = l ? line[Math.max(5, l[1]!.length) + 1] : undefined;
    if (hunk && (mark === "+" || mark === "-")) out.add(hunk);
  }
  return out;
}

/** The <step_hunks> listing the PRESENT prompt walks through. */
export function stepHunksText(hunks: StepHunk[]): string {
  if (!hunks.length) return "(no diff blocks: this step shows no changed code)";
  return [
    "The reader sees this step's change as these diff blocks, in this order. Give each at least one note, on a line of code (never on a comment):",
    ...hunks.map((h, i) => {
      const what = h.commentsOnly
        ? "only comments change: no note"
        : h.additions === 0
          ? `deletes ${h.deletions} line${h.deletions === 1 ? "" : "s"} only: put its note on a "-" line`
          : `+${h.additions} −${h.deletions}`;
      return `${i + 1}. ${h.id}  ${h.path}  @@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@  (${what})`;
    }),
  ].join("\n");
}

/** Where each diff line sits: its hunk, its position in it, and its kind. */
function lineIndexOf(inv: ChangeInventory) {
  const index = new Map<string, { hunk: string; pos: number; kind: string }>();
  for (const h of inv.hunks)
    h.lines.forEach((l, pos) => {
      index.set(l.id, { hunk: h.id, pos, kind: l.kind });
    });
  return index;
}

/** The hunks the reader will show for a step: the concept's own, plus any its body cites. */
function shownHunks(v: PresentCall, required: StepHunk[], inv: ChangeInventory) {
  const hunkById = new Map(inv.hunks.map((h) => [h.id, h]));
  const shown = new Map(required.map((h) => [h.id, h.path]));
  const refs = new Map(v.refs.map((r) => [r.id, r]));
  // like the reader: a block's refs and the {{ref:…}} tokens in its text
  const cited = v.body.flatMap((b) => [
    ...b.refs,
    ...extractTokens(b.text)
      .filter((t) => t.kind === "ref")
      .map((t) => t.id),
  ]);
  const files = new Map(inv.files.map((f) => [f.id, f.path]));
  for (const id of cited) {
    const r = refs.get(id);
    if (!r || !r.fileId.startsWith("F")) continue;
    const hunk = hunkOfLine(r.from);
    if (hunk && hunkById.has(hunk) && !shown.has(hunk))
      shown.set(hunk, files.get(hunkById.get(hunk)!.fileId) ?? hunk);
  }
  return shown;
}

/**
 * The diff blocks a step will show that none of its notes sits on, in the
 * reader's order (hunk id → file path). A follow-up asks for just these.
 */
export function unannotatedHunks(
  v: PresentCall,
  required: StepHunk[],
  inv: ChangeInventory,
): { id: string; path: string }[] {
  const lineIndex = lineIndexOf(inv);
  const covered = new Set(v.annotations.map((a) => lineIndex.get(a.at)?.hunk).filter(Boolean));
  const comments = commentLines(inv);
  const quiet = new Set(
    inv.hunks
      .filter((h) => h.lines.every((l) => l.kind === "context" || comments.has(l.id)))
      .map((h) => h.id),
  );
  return [...shownHunks(v, required, inv)]
    .filter(([id]) => !covered.has(id) && !quiet.has(id))
    .map(([id, path]) => ({ id, path }));
}

/**
 * Advisory checks of a step's notes (listed in a repair round that hard
 * problems need anyway; a gap left after that is filled by a small
 * follow-up call): every hunk the reader will show has a note, a
 * deletion-only hunk's note sits on a deleted line, the notes run top to
 * bottom, hunk by hunk, and no note is longer than the reader's cap.
 */
export function walkthroughAdvice(
  v: PresentCall,
  required: StepHunk[],
  inv: ChangeInventory,
): string[] {
  const out: string[] = [];
  const lineIndex = lineIndexOf(inv);
  const hunkById = new Map(inv.hunks.map((h) => [h.id, h]));
  const shown = shownHunks(v, required, inv);

  const notes = v.annotations.map((a, i) => ({ n: i + 1, at: a.at, line: lineIndex.get(a.at) }));
  const comments = commentLines(inv);
  for (const note of notes)
    if (!note.line) out.push(`note ${note.n} is at ${note.at}, which is not a diff line`);
    else if (comments.has(note.at))
      out.push(
        `note ${note.n} is on a comment line (${note.at}): explain the code, not what its comments already say`,
      );

  const missing = unannotatedHunks(v, required, inv).map(({ id, path }) => [id, path] as const);
  if (missing.length)
    out.push(
      `${missing.length === 1 ? "this hunk has" : "these hunks have"} no note: ${missing
        .map(([id, path]) => `${id} (${path})`)
        .join(", ")}; add at least one note on a changed line of each, in reading order`,
    );

  for (const [id] of shown) {
    const h = hunkById.get(id);
    if (!h || h.lines.some((l) => l.kind === "add")) continue;
    const own = notes.filter((n) => n.line?.hunk === id);
    if (own.length && !own.some((n) => n.line!.kind === "del"))
      out.push(`hunk ${id} only deletes code: put its note on one of its "-" lines`);
  }

  // reading order: hunk by hunk (never back to one already left), top to bottom inside
  const left = new Set<string>();
  let prev: (typeof notes)[number] | undefined;
  for (const note of notes) {
    if (!note.line) continue;
    if (prev?.line && prev.line.hunk !== note.line.hunk) left.add(prev.line.hunk);
    if (left.has(note.line.hunk))
      out.push(
        `note ${note.n} (at ${note.at}) goes back to hunk ${note.line.hunk}, which earlier notes already left; keep each hunk's notes together`,
      );
    else if (prev?.line && prev.line.hunk === note.line.hunk && note.line.pos < prev.line.pos)
      out.push(
        `note ${note.n} (at ${note.at}) is above note ${prev.n} (at ${prev.at}); order the notes top to bottom`,
      );
    prev = note;
  }

  v.annotations.forEach((a, i) => {
    const n = visibleLength(a.text);
    if (n > LIMITS.annotation)
      out.push(`note ${i + 1} is ${n} characters; keep it under ${PROMPT_BUDGETS.note}`);
  });
  return out;
}
