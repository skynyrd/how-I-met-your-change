import { type DiagramSpec, diagramGroups, type ExportLayout } from "@himyc/schema";
import { useEffect, useState } from "react";
import { simpleLayout } from "./fallback";
import { sequenceLayout } from "./sequence";

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface EdgePath {
  key: string;
  from: string;
  to: string;
  points: { x: number; y: number }[];
  label?: { text: string; x: number; y: number; w: number; h: number };
}

/** An application, service or library: a labelled region around its nodes. */
export interface GroupBox {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A sequence diagram's participant, down the page. */
export interface Lifeline {
  id: string;
  x: number;
  y1: number;
  y2: number;
}

export interface Layout {
  width: number;
  height: number;
  nodes: Map<string, NodeBox>;
  edges: EdgePath[];
  groups: GroupBox[];
  /** Set for a sequence diagram. */
  lifelines?: Lifeline[];
}

const CHAR = 7.9; // ≈ average glyph width of 14px Instrument Sans
const SUB_CHAR = 6.6;

export function nodeSize(n: DiagramSpec["nodes"][number]) {
  const w = Math.max(n.label.length * CHAR, (n.sublabel?.length ?? 0) * SUB_CHAR) + 28;
  return { w: Math.max(96, Math.ceil(w)), h: n.sublabel ? 58 : 42 };
}

/** An edge label's box (12px text and its halo); a failing edge's label starts with "✕ ". */
export const labelWidth = (text: string, failing = false) =>
  (text.length + (failing ? 2 : 0)) * 6.8 + 12;
/** A group's name (12px, semibold) and the room around it. */
export const groupLabelWidth = (text: string) => text.length * 7.2 + 28;
/** Above a group's nodes: the room its name takes. */
export const GROUP_HEAD = 34;
export const GROUP_PAD = 14;

const GROUP = "group:";

interface ElkNode {
  id: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  children?: ElkNode[];
}
type ElkLike = { layout(graph: unknown): Promise<ElkResult> };
interface ElkResult {
  width?: number;
  height?: number;
  children?: ElkNode[];
  edges?: {
    id: string;
    sections?: {
      startPoint: { x: number; y: number };
      endPoint: { x: number; y: number };
      bendPoints?: { x: number; y: number }[];
    }[];
    labels?: { text: string; x?: number; y?: number; width?: number; height?: number }[];
  }[];
}

let elk: Promise<ElkLike> | null = null;
function getElk(): Promise<ElkLike> {
  if (!elk)
    elk = import("elkjs/lib/elk.bundled.js").then(
      (m) => new (m.default as unknown as new () => ElkLike)(),
    );
  return elk;
}

const cache = new Map<string, Promise<Layout>>();

/** Identifies a diagram's layout: its kind, nodes, sizes, edges and groups. */
export function layoutKey(spec: DiagramSpec): string {
  const groups = diagramGroups(spec);
  return JSON.stringify([
    spec.nodes.map((n) => [n.id, n.label, n.sublabel]),
    spec.edges.map((e) => [e.from, e.to, e.label]),
    ...(spec.kind === "sequence" ? ["sequence"] : []),
    ...(groups.length ? [groups.map((g) => [g.label, g.nodeIds])] : []),
  ]);
}

export function layoutDiagram(spec: DiagramSpec): Promise<Layout> {
  const key = layoutKey(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  if (spec.kind === "sequence") {
    // our own layout (D10.1): no ELK, the same online and offline
    const p = Promise.resolve(sequenceLayout(spec));
    cache.set(key, p);
    return p;
  }
  if (precomputed) {
    // the offline page has no ELK: precomputed, else a simple layered layout
    const p = Promise.resolve(precomputed.get(key) ?? simpleLayout(spec));
    cache.set(key, p);
    return p;
  }
  const direction = spec.nodes.length <= 3 && spec.kind !== "state" ? "RIGHT" : "DOWN";
  const groups = diagramGroups(spec);
  const leaf = (n: DiagramSpec["nodes"][number]) => ({
    id: n.id,
    width: nodeSize(n).w,
    height: nodeSize(n).h,
  });
  // an application is a compound node around its nodes, where its first node is
  const groupOf = new Map(groups.flatMap((g) => g.nodeIds.map((id) => [id, g] as const)));
  const placed = new Set<string>();
  const children = spec.nodes.flatMap((n): object[] => {
    const g = groupOf.get(n.id);
    if (!g) return [leaf(n)];
    if (placed.has(g.id)) return [];
    placed.add(g.id);
    return [
      {
        id: GROUP + g.id,
        layoutOptions: {
          "elk.padding": `[top=${GROUP_HEAD},left=${GROUP_PAD},bottom=${GROUP_PAD},right=${GROUP_PAD}]`,
          "elk.nodeSize.constraints": "MINIMUM_SIZE",
          "elk.nodeSize.minimum": `(${Math.ceil(groupLabelWidth(g.label))}, 0)`,
        },
        children: spec.nodes.filter((m) => groupOf.get(m.id) === g).map(leaf),
      },
    ];
  });
  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": direction,
      "elk.spacing.nodeNode": "28",
      "elk.layered.spacing.nodeNodeBetweenLayers": direction === "RIGHT" ? "64" : "44",
      "elk.spacing.edgeLabel": "6",
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
      "elk.edgeLabels.placement": "CENTER",
      "elk.padding": "[top=12,left=12,bottom=12,right=12]",
      // edges cross between applications; every position is the diagram's own
      ...(groups.length
        ? {
            "elk.hierarchyHandling": "INCLUDE_CHILDREN",
            "elk.json.shapeCoords": "ROOT",
            "elk.json.edgeCoords": "ROOT",
          }
        : {}),
    },
    children,
    edges: spec.edges.map((e, i) => ({
      id: `e${i}`,
      sources: [e.from],
      targets: [e.to],
      labels: e.label
        ? [{ text: e.label, width: labelWidth(e.label, e.status === "failing"), height: 18 }]
        : [],
    })),
  };
  const p = getElk()
    .then((engine) => engine.layout(graph))
    .then((res): Layout => {
      const nodes = new Map<string, NodeBox>();
      const boxes: GroupBox[] = [];
      const box = (c: ElkNode) => ({ x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });
      const walk = (cs: ElkNode[] = []) => {
        for (const c of cs) {
          if (!c.id.startsWith(GROUP)) nodes.set(c.id, { id: c.id, ...box(c) });
          else {
            const id = c.id.slice(GROUP.length);
            boxes.push({ id, label: groups.find((g) => g.id === id)?.label ?? "", ...box(c) });
            walk(c.children);
          }
        }
      };
      walk(res.children);
      const edges: EdgePath[] = (res.edges ?? []).map((e, i) => {
        const s = e.sections?.[0];
        const spec_e = spec.edges[i]!;
        const pts = s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : [];
        const l = e.labels?.[0];
        const path: EdgePath = {
          key: `${spec_e.from}>${spec_e.to}#${i}`,
          from: spec_e.from,
          to: spec_e.to,
          points: pts,
        };
        if (l && spec_e.label)
          path.label = {
            text: spec_e.label,
            x: l.x ?? 0,
            y: l.y ?? 0,
            w: l.width ?? 0,
            h: l.height ?? 0,
          };
        return path;
      });
      return { width: res.width ?? 0, height: res.height ?? 0, nodes, edges, groups: boxes };
    });
  cache.set(key, p);
  return p;
}

export function useLayout(spec: DiagramSpec | null): Layout | null {
  const [layout, setLayout] = useState<Layout | null>(() =>
    !spec
      ? null
      : spec.kind === "sequence"
        ? sequenceLayout(spec)
        : precomputed
          ? (precomputed.get(layoutKey(spec)) ?? simpleLayout(spec))
          : null,
  );
  useEffect(() => {
    let alive = true;
    if (!spec) return;
    layoutDiagram(spec).then((l) => alive && setLayout(l));
    return () => {
      alive = false;
    };
  }, [spec]);
  return layout;
}

// ── precomputed layouts (Epic 16, D16.3) ───────────────────────────
// The offline page ships no ELK: the exporting reader lays out every diagram
// with the code above and embeds the positions.

let precomputed: Map<string, Layout> | null = null;

/** The offline page: use these layouts and never load ELK. */
export function installPrecomputedLayouts(layouts: ExportLayout[]) {
  precomputed = new Map(
    layouts.map((l) => [
      l.key,
      {
        width: l.width,
        height: l.height,
        nodes: new Map(l.nodes.map((n) => [n.id, n])),
        edges: l.edges.map((e) => ({ ...e })),
        groups: (l.groups ?? []).map((g) => ({ ...g })),
      },
    ]),
  );
}

/** Layouts of these diagrams, for export (a sequence is laid out in the page itself). */
export async function precomputeLayouts(specs: DiagramSpec[]): Promise<ExportLayout[]> {
  const out = new Map<string, ExportLayout>();
  for (const spec of specs) {
    const key = layoutKey(spec);
    if (out.has(key) || spec.kind === "sequence") continue;
    const l = await layoutDiagram(spec);
    out.set(key, {
      key,
      width: l.width,
      height: l.height,
      nodes: [...l.nodes.values()].map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
      edges: l.edges.map((e) => ({
        key: e.key,
        from: e.from,
        to: e.to,
        points: e.points.map(({ x, y }) => ({ x, y })),
        ...(e.label ? { label: { ...e.label } } : {}),
      })),
      ...(l.groups.length ? { groups: l.groups.map((g) => ({ ...g })) } : {}),
    });
  }
  return [...out.values()];
}
