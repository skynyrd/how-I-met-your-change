import {
  type ChangeInventory,
  type ChangeUnit,
  HARD_MECHANICAL,
  type InventoryIndex,
  indexInventory,
} from "@himyc/schema";

/** Provider-agnostic token estimate (D5.6): ≈ 3.5 chars per token for code. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

export function isHardMechanical(unit: ChangeUnit): boolean {
  return unit.signals.some((s) => HARD_MECHANICAL.has(s.signal));
}

/** Changed lines that are candidates for the story (excludes hard-mechanical units). */
export function relevantSize(inv: ChangeInventory): { units: number; lines: number } {
  const rel = inv.units.filter((u) => !isHardMechanical(u));
  return { units: rel.length, lines: rel.reduce((a, u) => a + u.lineIds.length, 0) };
}

export interface FormatOptions {
  /** Context lines to keep around changes inside the hunk (default: all from the diff). */
  context?: number;
  /** Hard cap on lines printed per unit; the rest is elided explicitly. */
  maxLines?: number;
  /** Print only changed lines (classification batches). */
  changedOnly?: boolean;
}

/**
 * Render one unit in the labelled, citable format (D5.5):
 *
 *   ### U17  F3 src/payment/PaymentService.ts  ·  class PaymentService (modified)
 *   signals: test-file
 *   @@ F3.H2  -40,7 +40,12 @@
 *   L1    async charge(order) {
 *   L2  - const res = await stripe.charge(order)
 *   L3  + const key = idempotencyKey(order)
 */
export function formatUnit(
  unit: ChangeUnit,
  idx: InventoryIndex,
  opts: FormatOptions = {},
): string {
  const file = idx.fileById.get(unit.fileId)!;
  const rename = file.oldPath ? ` (renamed from ${file.oldPath})` : "";
  const symbol = unit.symbol ? `  ·  ${unit.symbol.name}` : "";
  const out = [`### ${unit.id}  ${file.id} ${file.path}${rename}${symbol}  [${file.status}]`];
  if (unit.signals.length) out.push(`signals: ${unit.signals.map((s) => s.signal).join(", ")}`);
  if (unit.hunkIds.length === 0) {
    out.push(file.isBinary ? "(binary file)" : "(no textual changes)");
    return out.join("\n");
  }
  const changed = new Set(unit.lineIds);
  let printed = 0;
  for (const hid of unit.hunkIds) {
    const h = idx.hunkById.get(hid)!;
    out.push(`@@ ${h.id}  -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`);
    const keep = keepMask(
      h.lines.map((l) => changed.has(l.id)),
      opts.changedOnly ? 0 : (opts.context ?? Number.POSITIVE_INFINITY),
    );
    let elided = 0;
    h.lines.forEach((l, i) => {
      if (!keep[i]) {
        elided++;
        return;
      }
      if (opts.maxLines !== undefined && printed >= opts.maxLines) {
        elided++;
        return;
      }
      if (elided) {
        out.push(`      … ${elided} line${elided === 1 ? "" : "s"} omitted …`);
        elided = 0;
      }
      const local = l.id.slice(l.id.lastIndexOf(".") + 1);
      const mark = l.kind === "add" ? "+" : l.kind === "del" ? "-" : " ";
      out.push(`${local.padEnd(5)} ${mark} ${l.text}`);
      printed++;
    });
    if (elided) out.push(`      … ${elided} line${elided === 1 ? "" : "s"} omitted …`);
  }
  return out.join("\n");
}

function keepMask(changed: boolean[], context: number): boolean[] {
  if (!Number.isFinite(context)) return changed.map(() => true);
  const keep = changed.map(() => false);
  changed.forEach((c, i) => {
    if (!c) return;
    for (let j = Math.max(0, i - context); j <= Math.min(changed.length - 1, i + context); j++)
      keep[j] = true;
  });
  return keep;
}

export interface PackResult {
  text: string;
  includedUnitIds: string[];
  omittedUnitIds: string[];
  tokens: number;
}

/**
 * Pack units into a budget, in the given priority order. Units that don't fit
 * are listed as omitted (never silently dropped).
 */
export function packUnits(
  inv: ChangeInventory,
  unitIds: string[],
  budgetTokens: number,
  opts: FormatOptions = {},
): PackResult {
  const idx = indexInventory(inv);
  const parts: string[] = [];
  const included: string[] = [];
  const omitted: string[] = [];
  let tokens = 0;
  for (const id of unitIds) {
    const unit = idx.unitById.get(id);
    if (!unit) continue;
    const text = formatUnit(unit, idx, opts);
    const t = estimateTokens(text) + 1;
    if (tokens + t > budgetTokens && included.length > 0) {
      omitted.push(id);
      continue;
    }
    parts.push(text);
    included.push(id);
    tokens += t;
  }
  if (omitted.length)
    parts.push(`(${omitted.length} more units omitted for length: ${omitted.join(", ")})`);
  return { text: parts.join("\n\n"), includedUnitIds: included, omittedUnitIds: omitted, tokens };
}

/** Split units into batches that each fit the budget (classification fan-out). */
export function batchUnits(
  inv: ChangeInventory,
  unitIds: string[],
  budgetTokens: number,
  opts: FormatOptions = { context: 2, maxLines: 80 },
): string[][] {
  const idx = indexInventory(inv);
  const batches: string[][] = [];
  let cur: string[] = [];
  let tokens = 0;
  for (const id of unitIds) {
    const unit = idx.unitById.get(id);
    if (!unit) continue;
    const t = estimateTokens(formatUnit(unit, idx, opts));
    if (cur.length && tokens + t > budgetTokens) {
      batches.push(cur);
      cur = [];
      tokens = 0;
    }
    cur.push(id);
    tokens += t;
  }
  if (cur.length) batches.push(cur);
  return batches;
}
