import type { DiagramSpec, ExportLayout } from "@himyc/schema";
import { useEffect, useState } from "react";
import { simpleLayout } from "./fallback";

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

export interface Layout {
  width: number;
  height: number;
  nodes: Map<string, NodeBox>;
  edges: EdgePath[];
}

const CHAR = 7.9; // ≈ average glyph width of 14px Instrument Sans
const SUB_CHAR = 6.6;

export function nodeSize(n: DiagramSpec["nodes"][number]) {
  const w = Math.max(n.label.length * CHAR, (n.sublabel?.length ?? 0) * SUB_CHAR) + 28;
  return { w: Math.max(96, Math.ceil(w)), h: n.sublabel ? 58 : 42 };
}

type ElkLike = { layout(graph: unknown): Promise<ElkResult> };
interface ElkResult {
  width?: number;
  height?: number;
  children?: { id: string; x?: number; y?: number; width?: number; height?: number }[];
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

/** Identifies a diagram's layout: its nodes, sizes and edges. */
export function layoutKey(spec: DiagramSpec): string {
  return JSON.stringify([
    spec.nodes.map((n) => [n.id, n.label, n.sublabel]),
    spec.edges.map((e) => [e.from, e.to, e.label]),
  ]);
}

export function layoutDiagram(spec: DiagramSpec): Promise<Layout> {
  const key = layoutKey(spec);
  const hit = cache.get(key);
  if (hit) return hit;
  if (precomputed) {
    // the offline page has no ELK: precomputed, else a simple layered layout
    const p = Promise.resolve(precomputed.get(key) ?? simpleLayout(spec));
    cache.set(key, p);
    return p;
  }
  const direction = spec.nodes.length <= 3 && spec.kind !== "state" ? "RIGHT" : "DOWN";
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
    },
    children: spec.nodes.map((n) => ({ id: n.id, width: nodeSize(n).w, height: nodeSize(n).h })),
    edges: spec.edges.map((e, i) => ({
      id: `e${i}`,
      sources: [e.from],
      targets: [e.to],
      labels: e.label ? [{ text: e.label, width: e.label.length * 6.8 + 12, height: 18 }] : [],
    })),
  };
  const p = getElk()
    .then((engine) => engine.layout(graph))
    .then((res): Layout => {
      const nodes = new Map<string, NodeBox>();
      for (const c of res.children ?? [])
        nodes.set(c.id, { id: c.id, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0 });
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
      return { width: res.width ?? 0, height: res.height ?? 0, nodes, edges };
    });
  cache.set(key, p);
  return p;
}

export function useLayout(spec: DiagramSpec | null): Layout | null {
  const [layout, setLayout] = useState<Layout | null>(() =>
    spec && precomputed ? (precomputed.get(layoutKey(spec)) ?? simpleLayout(spec)) : null,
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
      },
    ]),
  );
}

/** Layouts of these diagrams, for export. */
export async function precomputeLayouts(specs: DiagramSpec[]): Promise<ExportLayout[]> {
  const out = new Map<string, ExportLayout>();
  for (const spec of specs) {
    const key = layoutKey(spec);
    if (out.has(key)) continue;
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
    });
  }
  return [...out.values()];
}
