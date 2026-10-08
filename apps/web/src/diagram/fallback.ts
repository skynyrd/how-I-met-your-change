import { type DiagramSpec, diagramGroups } from "@himyc/schema";
import {
  type EdgePath,
  GROUP_HEAD,
  GROUP_PAD,
  type GroupBox,
  groupLabelWidth,
  type Layout,
  labelWidth,
  type NodeBox,
  nodeSize,
} from "./layout";
import { sequenceLayout } from "./sequence";

const PAD = 12;
const GAP_X = 28;
const GAP_Y = 44;

type SpecNode = DiagramSpec["nodes"][number];

/**
 * A small layered layout without ELK, top to bottom: for offline pages made
 * without precomputed layouts (`himyc export`). Rows follow the longest path
 * from the sources; edges bend once, orthogonally. Each application is a
 * column of its own, inside its region; the nodes outside every application
 * share one column.
 */
export function simpleLayout(spec: DiagramSpec): Layout {
  if (spec.kind === "sequence") return sequenceLayout(spec);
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
  const layers = [...new Set(layer.values())].sort((a, b) => a - b);

  // columns: one per application, where its first node is; one for the rest
  const groups = diagramGroups(spec);
  const groupOf = new Map(groups.flatMap((g) => g.nodeIds.map((id) => [id, g] as const)));
  const columns: { group?: (typeof groups)[number]; nodes: SpecNode[] }[] = [];
  for (const n of spec.nodes) {
    const g = groupOf.get(n.id);
    let col = columns.find((c) => c.group === g);
    if (!col) {
      col = g ? { group: g, nodes: [] } : { nodes: [] };
      columns.push(col);
    }
    col.nodes.push(n);
  }
  const rowsOf = (col: (typeof columns)[number]) =>
    layers.map((l) => col.nodes.filter((n) => layer.get(n.id) === l));
  const rowWidth = (row: SpecNode[]) =>
    row.reduce((w, n) => w + nodeSize(n).w, 0) + GAP_X * Math.max(0, row.length - 1);
  const rowHeight = layers.map((l) =>
    Math.max(0, ...spec.nodes.filter((n) => layer.get(n.id) === l).map((n) => nodeSize(n).h)),
  );
  const top = PAD + (groups.length ? GROUP_HEAD : 0);

  const nodes = new Map<string, NodeBox>();
  const boxes: GroupBox[] = [];
  let x = PAD;
  let bottom = top;
  for (const col of columns) {
    const rows = rowsOf(col);
    const pad = col.group ? GROUP_PAD : 0;
    const inner = Math.max(
      0,
      ...rows.map(rowWidth),
      col.group ? groupLabelWidth(col.group.label) - 2 * pad : 0,
    );
    let y = top;
    rows.forEach((row, r) => {
      const h = rowHeight[r]!;
      if (!row.length) {
        if (h) y += h + GAP_Y;
        return;
      }
      let at = x + pad + (inner - rowWidth(row)) / 2;
      for (const n of row) {
        const s = nodeSize(n);
        nodes.set(n.id, { id: n.id, x: at, y: y + (h - s.h) / 2, w: s.w, h: s.h });
        at += s.w + GAP_X;
      }
      y += h + GAP_Y;
    });
    const end = y - GAP_Y;
    bottom = Math.max(bottom, end);
    if (col.group)
      boxes.push({
        id: col.group.id,
        label: col.group.label,
        x,
        y: PAD,
        w: inner + 2 * pad,
        h: end + pad - PAD,
      });
    x += inner + 2 * pad + GAP_X;
  }
  // regions as tall as the tallest
  for (const b of boxes) b.h = bottom + GROUP_PAD - PAD;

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
      const w = labelWidth(e.label, e.status === "failing");
      const at =
        points.length > 2
          ? { x: end.x, y: (mid + end.y) / 2 }
          : { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };
      path.label = { text: e.label, x: at.x - w / 2, y: at.y - 9, w, h: 18 };
    }
    return [path];
  });
  const width = x - GAP_X + PAD;
  const height = Math.max(bottom + (groups.length ? GROUP_PAD : 0) + PAD, PAD * 2);
  return { width: Math.max(width, PAD * 2), height, nodes, edges, groups: boxes };
}
