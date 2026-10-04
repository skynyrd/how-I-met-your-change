/**
 * Laying out code in a narrow column (pure helpers for SplitDiff): strip the
 * indentation a block's lines share, measure each line's own indentation for
 * a hanging indent, and find token boundaries where a long line may wrap.
 */

/** Columns per tab — matches `tab-size` in SplitDiff.module.css. */
export const TAB_SIZE = 2;

/** Width of a line's leading whitespace in columns (a tab runs to the next stop). */
export function indentWidth(text: string, tab = TAB_SIZE): number {
  let col = 0;
  for (const ch of text) {
    if (ch === " ") col++;
    else if (ch === "\t") col += tab - (col % tab);
    else break;
  }
  return col;
}

/** The indentation every non-blank line shares, in columns. */
export function commonIndent(texts: string[], tab = TAB_SIZE): number {
  let min = Number.POSITIVE_INFINITY;
  for (const t of texts) if (t.trim() !== "") min = Math.min(min, indentWidth(t, tab));
  return Number.isFinite(min) ? min : 0;
}

/**
 * Removes `cols` columns of leading whitespace. Leading tabs become spaces
 * first, so relative indentation survives mixed tabs and spaces.
 */
export function stripIndent(text: string, cols: number, tab = TAB_SIZE): string {
  if (cols <= 0) return text;
  const lead = /^[ \t]*/.exec(text)![0];
  const width = indentWidth(lead, tab);
  return " ".repeat(Math.max(0, width - cols)) + text.slice(lead.length);
}

/** Strips the indentation all non-blank lines share; returns the lines and the amount. */
export function dedent(texts: string[], tab = TAB_SIZE): { lines: string[]; removed: number } {
  const removed = commonIndent(texts, tab);
  return { lines: texts.map((t) => stripIndent(t, removed, tab)), removed };
}

const WORD = /[\w$)\]'"`>]/;
const START = /[A-Za-z_$]/;

/**
 * Offsets where a line may wrap besides its spaces: before a member access
 * (`.name`, `?.name`, `::name`) and after an opening bracket, a comma or a
 * slash that is directly followed by more code. Wrapping prefers these to
 * breaking inside a name.
 */
export function breakOffsets(text: string): number[] {
  const out: number[] = [];
  const start = indentWidth(text, 1);
  for (let i = start + 1; i < text.length; i++) {
    const prev = text[i - 1]!;
    const ch = text[i]!;
    const next = text[i + 1] ?? "";
    if (ch === " " || ch === "\t" || prev === " " || prev === "\t") continue;
    if (ch === "." && WORD.test(prev) && START.test(next)) out.push(i);
    else if (ch === "?" && next === "." && WORD.test(prev)) out.push(i);
    else if (ch === ":" && next === ":" && WORD.test(prev)) out.push(i);
    else if ("([{,/".includes(prev) && !")]},;".includes(ch) && prev !== ch) out.push(i);
  }
  return out;
}
