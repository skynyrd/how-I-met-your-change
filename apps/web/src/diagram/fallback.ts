import type { DiagramSpec } from "@himyc/schema";
import { type EdgePath, type Layout, type NodeBox, nodeSize } from "./layout";

const PAD = 12;
const GAP_X = 28;
const GAP_Y = 44;

/**
 * A small layered layout without ELK, top to bottom: for offline pages made
 * without precomputed layouts (`himyc export`). Rows follow the longest path
 * from the sources; edges bend once, orthogonally.
 */
export function simpleLayout(spec: DiagramSpec): Layout {
  const ids = new Set(spec.nodes.map((n) => n.id));
  const layer = new Map(spec.nodes.map((n) => [n.id, 0]));
  for (let round = 0; round < spec.nodes.length; round++) {
    let changed = false;
    for (const e of spec.edges) {
      const a = layer.get(e.from);
      const b = layer.get(e.to);
      if (a === undefined || b === undefined || e.from === e.to) continue;
      if (b < a + 1 && a + 1 < spec.nodes.length) {
        layer.set(e.to, a + 1);
        changed = true;
      }
    }
    if (!changed) break; // cycles stop growing after one round per node
  }
  const rows = [...new Set(layer.values())]
    .sort((a, b) => a - b)
    .map((l) => spec.nodes.filter((n) => layer.get(n.id) === l));
  const rowWidth = (row: typeof spec.nodes) =>
    row.reduce((w, n) => w + nodeSize(n).w, 0) + GAP_X * Math.max(0, row.length - 1);
  const inner = Math.max(0, ...rows.map(rowWidth));
  const nodes = new Map<string, NodeBox>();
  let y = PAD;
  for (const row of rows) {
    let x = PAD + (inner - rowWidth(row)) / 2;
    const h = Math.max(...row.map((n) => nodeSize(n).h));
    for (const n of row) {
      const s = nodeSize(n);
      nodes.set(n.id, { id: n.id, x, y: y + (h - s.h) / 2, w: s.w, h: s.h });
      x += s.w + GAP_X;
    }
    y += h + GAP_Y;
  }
  const edges: EdgePath[] = spec.edges.flatMap((e, i) => {
    const a = nodes.get(e.from);
    const b = nodes.get(e.to);
    if (!a || !b || !ids.has(e.from) || !ids.has(e.to)) return [];
    const down = b.y > a.y + a.h / 2;
    const up = b.y + b.h < a.y;
    const start = down
      ? { x: a.x + a.w / 2, y: a.y + a.h }
      : up
        ? { x: a.x + a.w / 2, y: a.y }
        : { x: b.x > a.x ? a.x + a.w : a.x, y: a.y + a.h / 2 };
    const end = down
      ? { x: b.x + b.w / 2, y: b.y }
      : up
        ? { x: b.x + b.w / 2, y: b.y + b.h }
        : { x: b.x > a.x ? b.x : b.x + b.w, y: b.y + b.h / 2 };
    const mid = (start.y + end.y) / 2;
    const points =
      start.x === end.x || (!down && !up)
        ? [start, end]
        : [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end];
    const path: EdgePath = { key: `${e.from}>${e.to}#${i}`, from: e.from, to: e.to, points };
    if (e.label) {
      // on the last leg, just before the target: sibling edges don't share it
      const w = e.label.length * 6.8 + 12;
      const at =
        points.length > 2
          ? { x: end.x, y: (mid + end.y) / 2 }
          : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      path.label = { text: e.label, x: at.x - w / 2, y: at.y - 9, w, h: 18 };
    }
    return [path];
  });
  return { width: inner + PAD * 2, height: Math.max(y - GAP_Y + PAD, PAD * 2), nodes, edges };
}
