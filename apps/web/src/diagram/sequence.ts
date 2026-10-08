import { type DiagramSpec, diagramGroups, groupOfNode, sequenceParticipants } from "@himyc/schema";
import {
  type EdgePath,
  GROUP_PAD,
  type GroupBox,
  groupLabelWidth,
  type Layout,
  type Lifeline,
  labelWidth,
  type NodeBox,
  nodeSize,
} from "./layout";

const PAD = 12;
/** Above the participants: the band with the applications' names. */
const GROUP_BAND = 28;
/** Between two participants. */
const GAP = 28;
/** From the participants to the first message. */
const FIRST = 34;
/** From one message to the next. */
const ROW = 40;
/** A message to itself: a loop this wide and this tall. */
const SELF_W = 26;
const SELF_H = 16;
const LABEL_H = 18;

/** "3. returns the menu": messages are numbered in the order they happen. */
export const messageText = (i: number, label?: string) =>
  label ? `${i + 1}. ${label}` : `${i + 1}`;

/**
 * A sequence diagram (D10.1, our own layout): the participants side by side —
 * the members of one application together, inside its region — each with a
 * lifeline down the page, and the messages from top to bottom in the order of
 * the spec. Every label gets the room it needs between the lifelines it joins.
 */
export function sequenceLayout(spec: DiagramSpec): Layout {
  const people = sequenceParticipants(spec);
  const of = groupOfNode(spec);
  const groups = diagramGroups(spec);
  const index = new Map(people.map((n, i) => [n.id, i]));
  const sizes = people.map((n) => nodeSize(n));

  // the lifelines' x: boxes side by side, more room where one application ends
  const cx: number[] = [];
  people.forEach((n, i) => {
    if (i === 0) {
      cx.push(PAD + (of.has(n.id) ? GROUP_PAD : 0) + sizes[0]!.w / 2);
      return;
    }
    const prev = people[i - 1]!;
    const apart = of.get(prev.id) !== of.get(n.id);
    const gap =
      GAP + (apart ? (of.has(prev.id) ? GROUP_PAD : 0) + (of.has(n.id) ? GROUP_PAD : 0) : 0);
    cx.push(cx[i - 1]! + sizes[i - 1]!.w / 2 + gap + sizes[i]!.w / 2);
  });
  const widen = (from: number, by: number) => {
    for (let k = from; k < cx.length; k++) cx[k]! += by;
  };
  const span = (g: (typeof groups)[number]) => {
    const cols = g.nodeIds.map((id) => index.get(id)!);
    return { lo: Math.min(...cols), hi: Math.max(...cols) };
  };
  // an application's region: around its participants, wider when its name needs it
  const grow = new Map<string, number>();
  const edgeOf = (g: (typeof groups)[number]) => {
    const { lo, hi } = span(g);
    const more = (grow.get(g.id) ?? 0) / 2;
    return {
      left: cx[lo]! - sizes[lo]!.w / 2 - GROUP_PAD - more,
      right: cx[hi]! + sizes[hi]!.w / 2 + GROUP_PAD + more,
    };
  };
  for (const g of groups) {
    const { lo, hi } = span(g);
    const { left, right } = edgeOf(g);
    const short = groupLabelWidth(g.label) - (right - left);
    if (short <= 0) continue;
    grow.set(g.id, short);
    widen(lo, short / 2);
    widen(hi + 1, short / 2);
  }
  // a message's label fits between the lifelines it joins (the narrowest first)
  const messages = spec.edges.flatMap((e, i) => {
    const a = index.get(e.from);
    const b = index.get(e.to);
    return a === undefined || b === undefined ? [] : [{ e, i, a, b }];
  });
  for (const m of [...messages].sort((x, y) => Math.abs(x.a - x.b) - Math.abs(y.a - y.b))) {
    const w = labelWidth(messageText(m.i, m.e.label), m.e.status === "failing");
    if (m.a === m.b) {
      if (m.a + 1 >= cx.length) continue; // the last one: the diagram grows instead
      const short = SELF_W + 8 + w + 8 - (cx[m.a + 1]! - cx[m.a]!);
      if (short > 0) widen(m.a + 1, short);
      continue;
    }
    const lo = Math.min(m.a, m.b);
    const hi = Math.max(m.a, m.b);
    const short = w + 24 - (cx[hi]! - cx[lo]!);
    if (short > 0) for (let k = lo + 1; k <= hi; k++) widen(k, short / (hi - lo));
  }

  const headY = PAD + (groups.length ? GROUP_BAND : 0);
  const headH = Math.max(...sizes.map((s) => s.h));
  const nodes = new Map<string, NodeBox>(
    people.map((n, i) => {
      const s = sizes[i]!;
      return [
        n.id,
        { id: n.id, x: cx[i]! - s.w / 2, y: headY + (headH - s.h) / 2, w: s.w, h: s.h },
      ];
    }),
  );
  let right = Math.max(...people.map((_, i) => cx[i]! + sizes[i]!.w / 2));
  let y = headY + headH + FIRST;
  const edges: EdgePath[] = [];
  for (const { e, i, a, b } of messages) {
    const text = messageText(i, e.label);
    const w = labelWidth(text, e.status === "failing");
    const key = `${e.from}>${e.to}#${i}`;
    if (a === b) {
      const x = cx[a]!;
      edges.push({
        key,
        from: e.from,
        to: e.to,
        points: [
          { x, y },
          { x: x + SELF_W, y },
          { x: x + SELF_W, y: y + SELF_H },
          { x: x + 1, y: y + SELF_H },
        ],
        label: { text, x: x + SELF_W + 6, y: y + SELF_H / 2 - LABEL_H / 2, w, h: LABEL_H },
      });
      right = Math.max(right, x + SELF_W + 6 + w);
      y += ROW + SELF_H;
    } else {
      const dir = b > a ? 1 : -1;
      const mid = (cx[a]! + cx[b]!) / 2;
      edges.push({
        key,
        from: e.from,
        to: e.to,
        points: [
          { x: cx[a]!, y },
          { x: cx[b]! - dir, y },
        ],
        label: { text, x: mid - w / 2, y: y - LABEL_H - 3, w, h: LABEL_H },
      });
      y += ROW;
    }
  }
  const bottom = Math.max(y - ROW + 20, headY + headH + 24);
  const lifelines: Lifeline[] = people.map((n, i) => {
    const box = nodes.get(n.id)!;
    return { id: n.id, x: cx[i]!, y1: box.y + box.h, y2: bottom };
  });
  const boxes: GroupBox[] = groups.map((g) => {
    const { left, right: end } = edgeOf(g);
    return { id: g.id, label: g.label, x: left, y: PAD, w: end - left, h: bottom + 8 - PAD };
  });
  right = Math.max(right, ...boxes.map((g) => g.x + g.w));
  return {
    width: Math.ceil(right + PAD),
    height: Math.ceil(bottom + (groups.length ? 8 : 0) + PAD),
    nodes,
    edges,
    groups: boxes,
    lifelines,
  };
}
