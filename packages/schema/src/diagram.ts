// Diagram helpers shared by the reader and the Markdown export.
import type { DiagramSpec } from "./story";

type DiagramNode = DiagramSpec["nodes"][number];

export interface DiagramGroup {
  id: string;
  label: string;
  nodeIds: string[];
}

/** Only nodes that exist, each in the first group that names it, no empty groups. */
export function diagramGroups(spec: DiagramSpec): DiagramGroup[] {
  const ids = new Set(spec.nodes.map((n) => n.id));
  const seen = new Set<string>();
  const out: DiagramGroup[] = [];
  for (const g of spec.groups ?? []) {
    const nodeIds = g.nodeIds.filter((id) => ids.has(id) && !seen.has(id));
    for (const id of nodeIds) seen.add(id);
    if (nodeIds.length) out.push({ id: g.id, label: g.label, nodeIds });
  }
  return out;
}

export function groupOfNode(spec: DiagramSpec): Map<string, DiagramGroup> {
  return new Map(diagramGroups(spec).flatMap((g) => g.nodeIds.map((id) => [id, g] as const)));
}

/** Participants left to right, keeping each group's members together at its first member. */
export function sequenceParticipants(spec: DiagramSpec): DiagramNode[] {
  const of = groupOfNode(spec);
  const out: DiagramNode[] = [];
  const placed = new Set<string>();
  for (const n of spec.nodes) {
    if (placed.has(n.id)) continue;
    const g = of.get(n.id);
    for (const m of g ? spec.nodes.filter((x) => of.get(x.id) === g) : [n])
      if (!placed.has(m.id)) {
        placed.add(m.id);
        out.push(m);
      }
  }
  return out;
}
