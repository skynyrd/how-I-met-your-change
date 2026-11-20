import type { Block, Claim, CodeRef, DiagramSpec, EvidenceSource } from "@himyc/schema";
import type { BlockIR, ClaimIR, CodeRefIR, DiagramIR } from "./schemas";

/**
 * Converts stage IRs to story types, renumbering stage-local R/P ids into
 * story-global ids (every stage numbers its refs and claims from 1).
 */
export class IdSpace {
  private refN = 0;
  private claimN = 0;

  scope(): Scope {
    return new Scope(this);
  }
  nextRef(): string {
    return `R${++this.refN}`;
  }
  nextClaim(): string {
    return `P${++this.claimN}`;
  }
}

export class Scope {
  readonly refs = new Map<string, string>();
  readonly claims = new Map<string, string>();
  constructor(private readonly space: IdSpace) {}

  ref(local: string): string {
    let g = this.refs.get(local);
    if (!g) {
      g = this.space.nextRef();
      this.refs.set(local, g);
    }
    return g;
  }
  claim(local: string): string {
    let g = this.claims.get(local);
    if (!g) {
      g = this.space.nextClaim();
      this.claims.set(local, g);
    }
    return g;
  }

  text(s: string): string {
    return s.replace(/\{\{(ref|claim):([A-Za-z0-9.]+)\}\}/g, (_m, kind: string, id: string) =>
      kind === "ref" ? `{{ref:${this.ref(id)}}}` : `{{claim:${this.claim(id)}}}`,
    );
  }

  codeRef(r: CodeRefIR): CodeRef {
    const isContext = r.fileId.startsWith("X");
    const out: CodeRef = {
      id: this.ref(r.id),
      fileId: r.fileId,
      side: r.side,
      span: isContext
        ? {
            contextLines: {
              start: Number.parseInt(r.from, 10),
              end: Number.parseInt(r.to || r.from, 10),
            },
          }
        : { from: r.from, to: r.to || r.from },
      role: r.role,
    };
    if (!isContext && r.emphasis.length) out.emphasis = r.emphasis;
    if (r.label) out.label = r.label;
    return out;
  }

  claimOf(c: ClaimIR): Claim {
    const sources: EvidenceSource[] = c.evidence.sources.map((s) =>
      s.kind === "code" || s.kind === "test" || s.kind === "doc"
        ? { kind: s.kind, codeRef: this.ref(s.ref), ...(s.quote ? { quote: s.quote } : {}) }
        : { kind: s.kind, ref: s.ref, quote: s.quote },
    );
    return {
      id: this.claim(c.id),
      text: this.text(c.text),
      evidence: {
        level: c.evidence.level,
        sources,
        ...(c.evidence.reasoning ? { reasoning: c.evidence.reasoning } : {}),
      },
    };
  }

  block(b: BlockIR): Block | null {
    switch (b.type) {
      case "prose":
        return b.text.trim() ? { type: "prose", text: this.text(b.text) } : null;
      case "aside":
        return b.text.trim()
          ? { type: "aside", tone: b.tone === "none" ? "note" : b.tone, text: this.text(b.text) }
          : null;
      case "excerpt":
        return b.refs.length
          ? {
              type: "excerpt",
              refs: b.refs.map((r) => this.ref(r)),
              ...(b.text.trim() ? { caption: this.text(b.text) } : {}),
            }
          : null;
      case "diagram":
        return b.diagram ? { type: "diagram", diagram: this.diagram(b.diagram) } : null;
    }
  }

  blocks(bs: BlockIR[]): Block[] {
    return bs.map((b) => this.block(b)).filter((b): b is Block => b !== null);
  }

  diagram(d: DiagramIR): DiagramSpec {
    const out: DiagramSpec = {
      id: d.id || "diagram",
      kind: d.kind,
      nodes: d.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        ...(n.sublabel ? { sublabel: n.sublabel } : {}),
        role: n.role,
        status: n.status,
        ...(n.conceptId ? { conceptId: n.conceptId } : {}),
      })),
      edges: d.edges.map((e) => ({
        from: e.from,
        to: e.to,
        ...(e.label ? { label: e.label } : {}),
        status: e.status,
        style: e.style,
      })),
    };
    // the application each node belongs to: one group per name, in the order they appear
    const groups: NonNullable<DiagramSpec["groups"]> = [];
    for (const n of d.nodes) {
      const label = n.group.trim();
      if (!label) continue;
      let g = groups.find((x) => x.label.toLowerCase() === label.toLowerCase());
      if (!g) {
        g = { id: `g${groups.length + 1}`, label, nodeIds: [] };
        groups.push(g);
      }
      if (!groups.some((x) => x.nodeIds.includes(n.id))) g.nodeIds.push(n.id);
    }
    if (groups.length) out.groups = groups;
    if (d.title) out.title = d.title;
    if (d.caption) out.caption = this.text(d.caption);
    return out;
  }
}
