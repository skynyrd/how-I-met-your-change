import { type DiagramSpec, diagramGroups } from "@himyc/schema";
import { messageText } from "./sequence";

/**
 * Plain-text alternative (D10.4): screen readers and invalid-spec fallback.
 * It says first which application owns which component, then the connections
 * (a sequence: the messages in order, numbered as drawn).
 */
export function textAlternative(d: DiagramSpec): string {
  const label = new Map(d.nodes.map((n) => [n.id, n.label]));
  const owners = diagramGroups(d)
    .map((g) => `${g.label}: ${g.nodeIds.map((id) => label.get(id)).join(", ")}.`)
    .join(" ");
  const links = d.edges
    .map((e, i) =>
      d.kind === "sequence"
        ? messageText(
            i,
            `${label.get(e.from)} → ${label.get(e.to)}${e.label ? `: ${e.label}` : ""}`,
          )
        : `${label.get(e.from)} → ${label.get(e.to)}${e.label ? ` (${e.label})` : ""}`,
    )
    .join("; ");
  return [owners, links].filter(Boolean).join(" ");
}
