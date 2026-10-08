// Diagram helpers shared by the reader and the Markdown export (Epic 10).
import type { DiagramSpec } from "./story";

type DiagramNode = DiagramSpec["nodes"][number];

/** An application, service or library, and the nodes it owns. */
export interface DiagramGroup {
  id: string;
  label: string;
  nodeIds: string[];
}

/**
 * The groups of a diagram as they can be drawn: only nodes that exist, each
 * in the first group that names it, and no empty groups.
 */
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

/** The group each node is in (nodes outside every group are not in the map). */
export function groupOfNode(spec: DiagramSpec): Map<string, DiagramGroup> {
  return new Map(diagramGroups(spec).flatMap((g) => g.nodeIds.map((id) => [id, g] as const)));
}

/**
 * A sequence diagram's participants, left to right: the order of the spec,
 * with the members of a group side by side where its first member is.
 */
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
