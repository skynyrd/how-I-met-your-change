import { type BeforeAfter, type DiagramSpec, groupOfNode } from "@himyc/schema";
import { type ReactNode, useEffect, useId, useState } from "react";
import { RichText } from "../richtext/RichText";
import styles from "./Diagram.module.css";
import {
  type EdgePath,
  type GroupBox,
  type Layout,
  type Lifeline,
  layoutDiagram,
  type NodeBox,
  useLayout,
} from "./layout";
import { textAlternative } from "./text";

type Spec = DiagramSpec;
type SpecNode = Spec["nodes"][number];
type SpecEdge = Spec["edges"][number];

/** What a diagram draws behind its nodes, per state (before / after). */
interface Layer {
  edges: EdgePath[];
  groups: GroupBox[];
  lifelines: Lifeline[];
}

const layerOf = (l: Layout): Layer => ({
  edges: l.edges,
  groups: l.groups,
  lifelines: l.lifelines ?? [],
});

export function Diagram({
  spec,
  onNode,
  caption = true,
}: {
  spec: Spec;
  onNode?: (conceptId: string) => void;
  caption?: boolean;
}) {
  const layout = useLayout(spec);
  return (
    <figure className={styles.figure}>
      {spec.title ? <div className={styles.title}>{spec.title}</div> : null}
      {layout ? (
        <Svg
          layout={layout}
          specs={[spec]}
          visible={() => true}
          {...(onNode ? { onNode } : {})}
          label={textAlternative(spec)}
        />
      ) : (
        <div className={styles.placeholder} style={{ aspectRatio: "3 / 1" }} />
      )}
      {caption && spec.caption ? (
        <figcaption className={styles.caption}>
          <RichText text={spec.caption} as="span" />
        </figcaption>
      ) : null}
    </figure>
  );
}

/**
 * Before → after (D10.3): both layouts are computed; shared node ids move to
 * their new place, new nodes draw in, removed ones ghost out.
 */
export function Morph({
  value,
  show,
  onShow,
  onNode,
}: {
  value: BeforeAfter;
  show: "before" | "after";
  onShow?: (s: "before" | "after") => void;
  onNode?: (conceptId: string) => void;
}) {
  const [layouts, setLayouts] = useState<[Layout, Layout] | null>(null);
  useEffect(() => {
    let alive = true;
    Promise.all([layoutDiagram(value.before), layoutDiagram(value.after)]).then(
      (l) => alive && setLayouts(l),
    );
    return () => {
      alive = false;
    };
  }, [value]);
  const idx = show === "before" ? 0 : 1;
  const spec = idx === 0 ? value.before : value.after;
  return (
    <figure className={styles.figure}>
      <div className={styles.switch} role="tablist" aria-label="Before or after the change">
        {(["before", "after"] as const).map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={show === s}
            className={styles.switchItem}
            onClick={() => onShow?.(s)}
          >
            {s === "before" ? "Before" : "After"}
          </button>
        ))}
      </div>
      {layouts ? (
        <MorphSvg
          layouts={layouts}
          specs={[value.before, value.after]}
          idx={idx}
          label={textAlternative(spec)}
          {...(onNode ? { onNode } : {})}
        />
      ) : (
        <div className={styles.placeholder} style={{ aspectRatio: "3 / 1" }} />
      )}
      {spec.caption ? (
        <figcaption className={styles.caption}>
          <RichText text={spec.caption} as="span" />
        </figcaption>
      ) : null}
    </figure>
  );
}

function MorphSvg({
  layouts,
  specs,
  idx,
  label,
  onNode,
}: {
  layouts: [Layout, Layout];
  specs: [Spec, Spec];
  idx: 0 | 1;
  label: string;
  onNode?: (c: string) => void;
}) {
  const width = Math.max(layouts[0].width, layouts[1].width);
  const height = Math.max(layouts[0].height, layouts[1].height);
  // center each state horizontally within the shared box
  const offset = (l: Layout) => ({ dx: (width - l.width) / 2, dy: (height - l.height) / 2 });
  const merged: Layout = { width, height, nodes: new Map(), edges: [], groups: [] };
  const o = offset(layouts[idx]);
  const other = (idx === 0 ? 1 : 0) as 0 | 1;
  const oo = offset(layouts[other]);
  for (const [id, n] of layouts[other].nodes)
    merged.nodes.set(id, { ...n, x: n.x + oo.dx, y: n.y + oo.dy });
  for (const [id, n] of layouts[idx].nodes)
    merged.nodes.set(id, { ...n, x: n.x + o.dx, y: n.y + o.dy });
  const shift = (e: EdgePath, d: { dx: number; dy: number }): EdgePath => ({
    ...e,
    points: e.points.map((p) => ({ x: p.x + d.dx, y: p.y + d.dy })),
    ...(e.label ? { label: { ...e.label, x: e.label.x + d.dx, y: e.label.y + d.dy } } : {}),
  });
  const moved = (l: Layout): Layer => {
    const d = offset(l);
    return {
      edges: l.edges.map((e) => shift(e, d)),
      groups: l.groups.map((g) => ({ ...g, x: g.x + d.dx, y: g.y + d.dy })),
      lifelines: (l.lifelines ?? []).map((v) => ({
        ...v,
        x: v.x + d.dx,
        y1: v.y1 + d.dy,
        y2: v.y2 + d.dy,
      })),
    };
  };
  return (
    <Svg
      layout={merged}
      specs={specs}
      layers={[moved(layouts[0]), moved(layouts[1])]}
      visible={(id, s) => (s === undefined ? specs[idx].nodes.some((n) => n.id === id) : s === idx)}
      label={label}
      current={idx}
      {...(onNode ? { onNode } : {})}
    />
  );
}

function Svg({
  layout,
  specs,
  layers,
  visible,
  label,
  current = 0,
  onNode,
}: {
  layout: Layout;
  specs: Spec[];
  layers?: Layer[];
  visible: (nodeId: string, specIndex?: number) => boolean;
  label: string;
  current?: number;
  onNode?: (conceptId: string) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const nodeSpec = (id: string): SpecNode | undefined =>
    specs[current]?.nodes.find((n) => n.id === id) ??
    specs.flatMap((s) => s.nodes).find((n) => n.id === id);
  const owners = [specs[current], ...specs].flatMap((s) => (s ? [groupOfNode(s)] : []));
  const ownerOf = (id: string) => owners.find((m) => m.has(id))?.get(id)?.label;
  const sets = layers ?? [layerOf(layout)];
  const shown = (si: number) => sets.length === 1 || si === current || undefined;
  return (
    <svg
      className={styles.svg}
      viewBox={`0 0 ${Math.ceil(layout.width)} ${Math.ceil(layout.height)}`}
      role="img"
      aria-label={label}
      style={{ maxWidth: `${Math.ceil(layout.width) * 1.05}px` }}
    >
      <defs>
        <marker
          id={`a-${uid}`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M1 1 L9 5 L1 9" className={styles.arrow} />
        </marker>
        <marker
          id={`am-${uid}`}
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M1 1 L9 5 L1 9" className={styles.arrowMark} />
        </marker>
      </defs>
      {sets.map((l, si) =>
        l.groups.length || l.lifelines.length ? (
          <g key={`d${si}`} className={styles.decor} data-visible={shown(si)}>
            {l.groups.map((g) => (
              <g key={g.id} className={styles.group}>
                <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={6} className={styles.groupBox} />
                <text x={g.x + 12} y={g.y + 18} className={styles.groupLabel}>
                  {g.label}
                </text>
              </g>
            ))}
            {l.lifelines.map((v) => (
              <line key={v.id} x1={v.x} x2={v.x} y1={v.y1} y2={v.y2} className={styles.lifeline} />
            ))}
          </g>
        ) : null,
      )}
      {sets.map((l, si) => (
        <g key={si} className={styles.edges} data-visible={shown(si)}>
          {l.edges.map((e, i) => {
            const se = specs[si]?.edges[i] ?? specs[0]?.edges[i];
            return <Edge key={e.key} e={e} spec={se} uid={uid} />;
          })}
        </g>
      ))}
      {[...layout.nodes.values()].map((n) => {
        const s = nodeSpec(n.id);
        if (!s) return null;
        return (
          <Node
            key={n.id}
            box={n}
            spec={s}
            owner={ownerOf(n.id)}
            visible={visible(n.id)}
            onNode={onNode}
          />
        );
      })}
    </svg>
  );
}

function Edge({ e, spec, uid }: { e: EdgePath; spec: SpecEdge | undefined; uid: string }) {
  if (e.points.length < 2) return null;
  const d = e.points.map((p, i) => `${i ? "L" : "M"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const status = spec?.status ?? "unchanged";
  const marked = status === "added" || status === "changed" || status === "failing";
  const mid = e.label
    ? { x: e.label.x + e.label.w / 2, y: e.label.y + e.label.h / 2 }
    : midpoint(e.points);
  return (
    <g className={styles.edge} data-status={status} data-style={spec?.style ?? "sync"}>
      <path d={d} markerEnd={`url(#${marked ? "am" : "a"}-${uid})`} />
      {e.label ? (
        <>
          {/* the label hides what runs behind it: an application's boundary, a lifeline */}
          <rect
            x={mid.x - e.label.w / 2}
            y={mid.y - e.label.h / 2}
            width={e.label.w}
            height={e.label.h}
            rx={3}
            className={styles.edgeLabelBg}
          />
          <text
            x={mid.x}
            y={mid.y}
            className={styles.edgeLabel}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {status === "failing" ? "✕ " : ""}
            {e.label.text}
          </text>
        </>
      ) : status === "failing" ? (
        <text
          x={mid.x}
          y={mid.y}
          className={styles.edgeLabel}
          textAnchor="middle"
          dominantBaseline="central"
        >
          ✕
        </text>
      ) : null}
    </g>
  );
}

function Node({
  box,
  spec,
  owner,
  visible,
  onNode,
}: {
  box: NodeBox;
  spec: SpecNode;
  /** The application it belongs to. */
  owner: string | undefined;
  visible: boolean;
  onNode?: ((c: string) => void) | undefined;
}) {
  const status = spec.status ?? "unchanged";
  const clickable = !!(spec.conceptId && onNode);
  const content: ReactNode = (
    <>
      <title>{owner ? `${spec.label} · in ${owner}` : spec.label}</title>
      <rect width={box.w} height={box.h} className={styles.box} rx={1.5} />
      {status === "changed" ? (
        <path d={`M${box.w - 9} 0 L${box.w} 0 L${box.w} 9`} className={styles.tick} />
      ) : null}
      <text
        x={box.w / 2}
        y={spec.sublabel ? 23 : box.h / 2}
        className={styles.label}
        textAnchor="middle"
        dominantBaseline="central"
      >
        {spec.label}
      </text>
      {spec.sublabel ? (
        <text
          x={box.w / 2}
          y={41}
          className={styles.sublabel}
          textAnchor="middle"
          dominantBaseline="central"
        >
          {spec.sublabel}
        </text>
      ) : null}
    </>
  );
  return (
    <g
      className={styles.node}
      data-status={status}
      data-role={spec.role ?? "component"}
      data-visible={visible || undefined}
      data-clickable={clickable || undefined}
      style={{ transform: `translate(${box.x}px, ${box.y}px)` }}
      {...(clickable
        ? {
            role: "link",
            tabIndex: 0,
            "aria-label": `${spec.label}${owner ? `, in ${owner}` : ""} — go to the step`,
            onClick: () => onNode!(spec.conceptId!),
            onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && onNode!(spec.conceptId!),
          }
        : {})}
    >
      {content}
    </g>
  );
}

function midpoint(pts: { x: number; y: number }[]) {
  const a = pts[Math.floor((pts.length - 1) / 2)]!;
  const b = pts[Math.ceil((pts.length - 1) / 2)]!;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 8 };
}
