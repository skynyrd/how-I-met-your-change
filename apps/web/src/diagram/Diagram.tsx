import type { BeforeAfter, DiagramSpec } from "@himyc/schema";
import { type ReactNode, useEffect, useId, useState } from "react";
import { RichText } from "../richtext/RichText";
import styles from "./Diagram.module.css";
import { type EdgePath, type Layout, layoutDiagram, type NodeBox, useLayout } from "./layout";

type Spec = DiagramSpec;
type SpecNode = Spec["nodes"][number];
type SpecEdge = Spec["edges"][number];

/** Plain-text alternative (D10.4): screen readers and invalid-spec fallback. */
export function textAlternative(d: Spec): string {
  const label = new Map(d.nodes.map((n) => [n.id, n.label]));
  return d.edges
    .map((e) => `${label.get(e.from)} → ${label.get(e.to)}${e.label ? ` (${e.label})` : ""}`)
    .join("; ");
}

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
  const merged: Layout = { width, height, nodes: new Map(), edges: [] };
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
  const edgeSets = [
    layouts[0].edges.map((e) => shift(e, offset(layouts[0]))),
    layouts[1].edges.map((e) => shift(e, offset(layouts[1]))),
  ];
  return (
    <Svg
      layout={merged}
      specs={specs}
      edgeSets={edgeSets}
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
  edgeSets,
  visible,
  label,
  current = 0,
  onNode,
}: {
  layout: Layout;
  specs: Spec[];
  edgeSets?: EdgePath[][];
  visible: (nodeId: string, specIndex?: number) => boolean;
  label: string;
  current?: number;
  onNode?: (conceptId: string) => void;
}) {
  const uid = useId().replace(/:/g, "");
  const nodeSpec = (id: string): SpecNode | undefined =>
    specs[current]?.nodes.find((n) => n.id === id) ??
    specs.flatMap((s) => s.nodes).find((n) => n.id === id);
  const sets = edgeSets ?? [layout.edges];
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
      {sets.map((edges, si) => (
        <g
          key={si}
          className={styles.edges}
          data-visible={sets.length === 1 || si === current || undefined}
        >
          {edges.map((e, i) => {
            const se = specs[si]?.edges[i] ?? specs[0]?.edges[i];
            return <Edge key={e.key} e={e} spec={se} uid={uid} />;
          })}
        </g>
      ))}
      {[...layout.nodes.values()].map((n) => {
        const s = nodeSpec(n.id);
        if (!s) return null;
        return <Node key={n.id} box={n} spec={s} visible={visible(n.id)} onNode={onNode} />;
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
  visible,
  onNode,
}: {
  box: NodeBox;
  spec: SpecNode;
  visible: boolean;
  onNode?: ((c: string) => void) | undefined;
}) {
  const status = spec.status ?? "unchanged";
  const clickable = !!(spec.conceptId && onNode);
  const content: ReactNode = (
    <>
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
            "aria-label": `${spec.label} — go to the step`,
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
