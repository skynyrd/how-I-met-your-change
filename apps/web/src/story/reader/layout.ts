import { breakOffsets, dedent, indentWidth, TAB_SIZE } from "../codeLayout";
import type { DiffBlock } from "../walkthrough";

/**
 * Split or unified, decided per file (pure). The code pane is measured in
 * columns of the code font; each line's wrapping is simulated the way
 * SplitDiff sets it (pre-wrap, breaks at spaces and at the offered break
 * points, the first row beside the line's own indentation and continuation
 * rows two columns further in).
 */

/** Lines longer than this get break points (`<wbr>`) at member accesses, brackets and commas. */
export const WBR_MIN = 60;
/** Below this many columns per side, a split block reads as unified even when Split is chosen. */
export const MIN_SPLIT_COLS = 30;

/**
 * Lines longer than this offer break points: at most WBR_MIN, fewer in a
 * narrow column (a 56-character line in 33 columns needs them too).
 */
export const breakAfterFor = (cols: number) => Math.min(WBR_MIN, Math.max(16, cols));

export type ViewPref = "auto" | "split" | "unified";
export const parseViewPref = (raw: string): ViewPref | null =>
  raw === "auto" || raw === "split" || raw === "unified" ? raw : null;

/** Columns of code the pane offers, before the line-number digits are taken off. */
export interface Columns {
  /** per side of a split block */
  split: number;
  /** in a unified block */
  unified: number;
  /** Indentation is drawn at this share of its width (half on phones, see SplitDiff.module.css). */
  indentScale?: number;
}

export interface BlockLayout {
  view: "split" | "unified";
  /** Why a block reads in one column, when its caption should say so. */
  reason?: "long lines" | "narrow" | "new file" | "deleted" | "added lines" | "removed lines";
  /** One column of line numbers: a new or deleted file, or unchanged context. */
  oneSide: "new" | "old" | null;
  /** Rows of code the block takes in its layout (wrapped lines counted). */
  rows: number;
  /** Width of its line numbers, in digits (at least 2). */
  digits: number;
  /** Lines longer than this offer break points (breakAfterFor the block's columns). */
  breakAfter: number;
}

/** Expands tabs to TAB_SIZE stops, like `tab-size` in SplitDiff.module.css. */
function expandTabs(text: string): string {
  if (!text.includes("\t")) return text;
  let out = "";
  for (const ch of text) out += ch === "\t" ? " ".repeat(TAB_SIZE - (out.length % TAB_SIZE)) : ch;
  return out;
}

/**
 * The rows one line of code takes at `cols` columns. Its indentation is
 * drawn beside the first row (at `indentScale` of its width) and is no
 * break point; continuation rows hang two columns further in.
 */
export function wrapRows(
  raw: string,
  cols: number,
  { indentScale = 1, breakAfter = WBR_MIN }: { indentScale?: number; breakAfter?: number } = {},
): number {
  const text = expandTabs(raw);
  if (cols < 1) return Math.max(1, text.length);
  const lead = indentWidth(text);
  const body = text.slice(lead);
  const n = body.length;
  const indent = lead * indentScale;
  const first = Math.max(1, Math.floor(cols - indent));
  if (n <= first) return 1;
  const rest = Math.max(1, Math.floor(cols - indent - 2));
  const wbr = text.length > breakAfter ? new Set(breakOffsets(text).map((o) => o - lead)) : null;
  let pos = 0;
  let width = first;
  let rows = 0;
  while (pos < n) {
    rows++;
    if (n - pos <= width) break;
    // spaces at the end of a row hang past it
    let end = pos + width;
    while (end < n && body[end] === " ") end++;
    let at = -1;
    if (end > pos + width) at = end;
    else
      for (let k = pos + width; k > pos; k--)
        if ((body[k - 1] === " " && body[k] !== " ") || wbr?.has(k)) {
          at = k;
          break;
        }
    pos = at === -1 ? pos + width : at; // no break point: the line breaks anywhere
    width = rest;
    if (rows > 400) break;
  }
  return rows;
}

const MAX_ROWS_SPLIT = 2;
const FIT_SHARE = 0.9;

/** The one side a block has, if it has only one (a new or deleted file, or added/removed lines only). */
export function oneSideOf(block: DiffBlock): "new" | "old" | null {
  if (block.context) return "new";
  if (block.rows.every((r) => !r.left)) return "new";
  if (block.rows.every((r) => !r.right)) return "old";
  return null;
}

/**
 * How each block of a step reads. In Auto all blocks of one file share a
 * layout: split when ≥ 90% of the file's changed lines fit one row per side
 * and no line needs more than two; otherwise unified ("long lines"). A block
 * with one side is always one column. An explicit Split still gives way when
 * a side would get fewer than MIN_SPLIT_COLS columns.
 */
export function decideLayouts(
  blocks: readonly DiffBlock[],
  cols: Columns,
  pref: ViewPref,
): Map<string, BlockLayout> {
  const out = new Map<string, BlockLayout>();
  const prepared = blocks.map((b) => {
    const d = dedent(b.lines.map((l) => l.text));
    const text = new Map(b.lines.map((l, i) => [l.id, d.lines[i]!]));
    const digits = Math.max(
      2,
      String(Math.max(0, ...b.lines.map((l) => Math.max(l.oldNo ?? 0, l.newNo ?? 0)))).length,
    );
    const oneSide = oneSideOf(b);
    const splitCols = cols.split - digits;
    const unifiedCols = cols.unified - digits * (oneSide ? 1 : 2);
    return { b, text, digits, oneSide, splitCols, unifiedCols };
  });
  const indentScale = cols.indentScale ?? 1;
  const rowsAt = (text: string, c: number) =>
    wrapRows(text, c, { indentScale, breakAfter: breakAfterFor(c) });

  const rowsSplit = (p: (typeof prepared)[number]) => {
    let rows = 0;
    let worst = 0;
    for (const r of p.b.rows) {
      const l = r.left ? rowsAt(p.text.get(r.left.id) ?? r.left.text, p.splitCols) : 0;
      const rr = r.right ? rowsAt(p.text.get(r.right.id) ?? r.right.text, p.splitCols) : 0;
      rows += Math.max(1, l, rr);
      worst = Math.max(worst, l, rr);
    }
    return { rows, worst };
  };
  const rowsUnified = (p: (typeof prepared)[number]) =>
    p.b.lines.reduce((a, l) => a + rowsAt(p.text.get(l.id) ?? l.text, p.unifiedCols), 0);

  // Auto: one decision per file, over its two-sided blocks
  const splitFiles = new Set<string>();
  const roomyFiles = new Set<string>();
  if (pref === "auto") {
    const files = new Map<string, typeof prepared>();
    for (const p of prepared)
      if (!p.oneSide) files.set(p.b.path, [...(files.get(p.b.path) ?? []), p]);
    for (const [path, ps] of files) {
      if (ps.some((p) => p.splitCols < MIN_SPLIT_COLS)) continue;
      roomyFiles.add(path);
      let changed = 0;
      let fit = 0;
      let worst = 0;
      for (const p of ps) {
        for (const l of p.b.lines) {
          const rows = rowsAt(p.text.get(l.id) ?? l.text, p.splitCols);
          worst = Math.max(worst, rows);
          if (l.kind === "context") continue;
          changed++;
          if (rows === 1) fit++;
        }
      }
      if (worst <= MAX_ROWS_SPLIT && (changed === 0 || fit / changed >= FIT_SHARE))
        splitFiles.add(path);
    }
  }

  for (const p of prepared) {
    const base = { oneSide: p.oneSide, digits: p.digits };
    const unifiedBreak = breakAfterFor(p.unifiedCols);
    if (p.oneSide) {
      const header = p.b.header;
      const reason = p.b.context
        ? undefined
        : p.oneSide === "new"
          ? /^@@ -0,0 /.test(header)
            ? "new file"
            : "added lines"
          : /\+0,0 @@/.test(header)
            ? "deleted"
            : "removed lines";
      out.set(p.b.key, {
        ...base,
        view: "unified",
        rows: rowsUnified(p),
        breakAfter: unifiedBreak,
        ...(reason ? { reason } : {}),
      });
      continue;
    }
    const split =
      pref === "split"
        ? p.splitCols >= MIN_SPLIT_COLS
        : pref === "auto"
          ? splitFiles.has(p.b.path)
          : false;
    if (split)
      out.set(p.b.key, {
        ...base,
        view: "split",
        rows: rowsSplit(p).rows,
        breakAfter: breakAfterFor(p.splitCols),
      });
    else {
      const reason =
        pref === "split"
          ? "narrow"
          : pref === "auto" && roomyFiles.has(p.b.path)
            ? "long lines"
            : undefined;
      out.set(p.b.key, {
        ...base,
        view: "unified",
        rows: rowsUnified(p),
        breakAfter: unifiedBreak,
        ...(reason ? { reason } : {}),
      });
    }
  }
  return out;
}

/** Floors to a multiple of 4: only crossing a step of four columns re-decides the layout. */
export const quantize = (cols: number) => Math.max(0, Math.floor(cols / 4) * 4);

/**
 * Columns from measured widths (px): the code area, one `ch` of the code
 * font, one rem, and the marker column (rem). Mirrors the grid in
 * SplitDiff.module.css: per line, a number column (digits + 0.85rem, or
 * + 0.45rem on a phone), the marker column and the code with 0.5rem on its
 * right. On a phone (`narrow`) indentation is drawn at half its width.
 */
export function columnsFor(
  areaPx: number,
  chPx: number,
  remPx: number,
  markRem: number,
  narrow = false,
): Columns {
  const noPad = narrow ? NO_PAD_NARROW : NO_PAD;
  const fixed = (noPad + markRem + 0.5) * remPx;
  return {
    split: quantize(((areaPx - 1) / 2 - fixed) / chPx),
    unified: quantize((areaPx - fixed - noPad * remPx) / chPx),
    ...(narrow ? { indentScale: 0.5 } : {}),
  };
}

/** The number column's room beside its digits (rem), wide and on a phone. */
const NO_PAD = 0.85;
const NO_PAD_NARROW = 0.45;

/** The phone layout of diff blocks (SplitDiff.module.css). */
export const NARROW_QUERY = "(max-width: 700px)";
