import { hunkOfLine } from "./ids";
import type { ChangeInventory, ContextFile, DiffLine, Hunk } from "./inventory";
import type { CodeRef } from "./story";

export interface InventoryIndex {
  inventory: ChangeInventory;
  fileById: Map<string, ChangeInventory["files"][number]>;
  hunkById: Map<string, Hunk>;
  lineById: Map<string, DiffLine>;
  /** All diff lines of a file in display order. */
  linesByFile: Map<string, DiffLine[]>;
  unitById: Map<string, ChangeInventory["units"][number]>;
  contextById: Map<string, ContextFile>;
}

export function indexInventory(
  inventory: ChangeInventory,
  contextFiles: ContextFile[] = [],
): InventoryIndex {
  const fileById = new Map(inventory.files.map((f) => [f.id, f]));
  const hunkById = new Map(inventory.hunks.map((h) => [h.id, h]));
  const lineById = new Map<string, DiffLine>();
  const linesByFile = new Map<string, DiffLine[]>();
  for (const h of inventory.hunks) {
    const arr = linesByFile.get(h.fileId) ?? [];
    for (const l of h.lines) {
      lineById.set(l.id, l);
      arr.push(l);
    }
    linesByFile.set(h.fileId, arr);
  }
  return {
    inventory,
    fileById,
    hunkById,
    lineById,
    linesByFile,
    unitById: new Map(inventory.units.map((u) => [u.id, u])),
    contextById: new Map(contextFiles.map((c) => [c.id, c])),
  };
}

export interface ResolvedRef {
  ref: CodeRef;
  path: string;
  side: "old" | "new";
  /** For changed files: diff lines in the span. Empty for context files. */
  lines: DiffLine[];
  /** File line numbers on the ref's side. */
  startLine: number;
  endLine: number;
  emphasisLineIds: string[];
  isContext: boolean;
}

export type ResolveResult = { ok: true; value: ResolvedRef } | { ok: false; error: string };

const lineNo = (l: DiffLine, side: "old" | "new") => (side === "new" ? l.newNo : l.oldNo);

/** Does this diff line exist on the given side of the file? */
export function lineOnSide(l: DiffLine, side: "old" | "new"): boolean {
  return side === "new" ? l.kind !== "del" : l.kind !== "add";
}

export function resolveRef(ref: CodeRef, idx: InventoryIndex): ResolveResult {
  if (ref.fileId.startsWith("X")) {
    const cf = idx.contextById.get(ref.fileId);
    if (!cf) return { ok: false, error: `unknown context file ${ref.fileId}` };
    if (!("contextLines" in ref.span))
      return { ok: false, error: `${ref.id}: context file refs need a contextLines span` };
    const { start, end } = ref.span.contextLines;
    if (end < start) return { ok: false, error: `${ref.id}: end before start` };
    const inside = cf.ranges.some((r) => start >= r.start && end <= r.end);
    if (!inside)
      return {
        ok: false,
        error: `${ref.id}: lines ${start}-${end} were not retrieved for ${cf.path}`,
      };
    return {
      ok: true,
      value: {
        ref,
        path: cf.path,
        side: cf.side,
        lines: [],
        startLine: start,
        endLine: end,
        emphasisLineIds: [],
        isContext: true,
      },
    };
  }

  const file = idx.fileById.get(ref.fileId);
  if (!file) return { ok: false, error: `${ref.id}: unknown file ${ref.fileId}` };
  const all = idx.linesByFile.get(ref.fileId) ?? [];
  let lines: DiffLine[];

  if ("unitId" in ref.span) {
    const unit = idx.unitById.get(ref.span.unitId);
    if (!unit) return { ok: false, error: `${ref.id}: unknown unit ${ref.span.unitId}` };
    if (unit.fileId !== ref.fileId)
      return { ok: false, error: `${ref.id}: unit ${unit.id} is not in ${ref.fileId}` };
    const ids = new Set(unit.lineIds);
    // include the context lines between the unit's first and last changed line
    const first = all.findIndex((l) => ids.has(l.id));
    let last = -1;
    for (let i = all.length - 1; i >= 0; i--) {
      if (ids.has(all[i]!.id)) {
        last = i;
        break;
      }
    }
    lines = first >= 0 ? all.slice(first, last + 1) : [];
  } else if ("from" in ref.span) {
    const { from, to } = ref.span;
    const a = all.findIndex((l) => l.id === from);
    const b = all.findIndex((l) => l.id === to);
    if (a < 0) return { ok: false, error: `${ref.id}: line ${from} is not in ${ref.fileId}` };
    if (b < 0) return { ok: false, error: `${ref.id}: line ${to} is not in ${ref.fileId}` };
    if (b < a)
      return { ok: false, error: `${ref.id}: span ends (${to}) before it starts (${from})` };
    lines = all.slice(a, b + 1);
  } else {
    return { ok: false, error: `${ref.id}: contextLines spans are only valid for X files` };
  }

  const onSide = lines.filter((l) => lineOnSide(l, ref.side));
  if (onSide.length === 0)
    return { ok: false, error: `${ref.id}: span has no lines on the ${ref.side} side` };

  const spanIds = new Set(lines.map((l) => l.id));
  for (const e of ref.emphasis ?? []) {
    if (!spanIds.has(e))
      return { ok: false, error: `${ref.id}: emphasis ${e} is outside the span` };
  }

  return {
    ok: true,
    value: {
      ref,
      path: ref.side === "old" ? (file.oldPath ?? file.path) : file.path,
      side: ref.side,
      lines,
      startLine: lineNo(onSide[0]!, ref.side)!,
      endLine: lineNo(onSide[onSide.length - 1]!, ref.side)!,
      emphasisLineIds: ref.emphasis ?? [],
      isContext: false,
    },
  };
}

export { hunkOfLine };
