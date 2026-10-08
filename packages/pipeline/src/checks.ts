import {
  type ChangeInventory,
  type CodeRef,
  extractTokens,
  indexInventory,
  LIMITS,
  normalizeQuote,
  resolveRef,
  visibleLength,
} from "@himyc/schema";
import { PROMPT_BUDGETS } from "./prompts";
import type { ContextRegistry } from "./repo-tools";
import type { BlockIR, ClaimIR, CodeRefIR, DiagramIR } from "./schemas";

/**
 * Semantic checks for stage outputs (Epic 07 "semantic validation"). They
 * return human-readable problems that go back to the model in the single
 * repair round, so phrase them as instructions. Structural problems fail the
 * stage if the repair doesn't fix them; advisory ones (lengths) are accepted.
 */
export class Checker {
  constructor(
    private readonly inventory: ChangeInventory,
    private readonly registry: ContextRegistry,
    /** Normalized text sources quotes must come from, keyed by evidence kind. */
    private readonly corpus: Record<string, string>,
  ) {}

  refs(refs: CodeRefIR[], where: string): string[] {
    const idx = indexInventory(this.inventory, this.registry.list());
    const out: string[] = [];
    const seen = new Set<string>();
    for (const r of refs) {
      if (seen.has(r.id)) out.push(`${where}: ref id ${r.id} is defined twice`);
      seen.add(r.id);
      const res = resolveRef(localRef(r), idx);
      if (!res.ok) out.push(`${where}: ${res.error}`);
    }
    return out;
  }

  // ── advisory checks: cosmetic, asked for once, then fitted at assembly ──

  /** "headline is 152 characters; keep it under 110" when text passes the reader's cap. */
  length(where: string, text: string, limit: number, budget: number): string[] {
    const n = visibleLength(text);
    return n > limit ? [`${where} is ${n} characters; keep it under ${budget}`] : [];
  }

  refAdvice(refs: CodeRefIR[], where: string): string[] {
    return refs
      .filter((r) => r.emphasis.length > LIMITS.emphasisPerRef)
      .map(
        (r) =>
          `${where}: ${r.id} emphasizes ${r.emphasis.length} lines; keep it to the few (≤ 8) that matter most`,
      );
  }

  diagramAdvice(d: DiagramIR | null, where: string): string[] {
    if (!d) return [];
    const out: string[] = [];
    for (const n of d.nodes) {
      if (n.label.length > LIMITS.diagramLabel)
        out.push(
          `${where}: node label "${n.label}" is ${n.label.length} characters; keep labels under ${PROMPT_BUDGETS.diagramLabel}`,
        );
      if (n.sublabel.length > LIMITS.diagramSublabel)
        out.push(
          `${where}: sublabel of ${n.id} is ${n.sublabel.length} characters; keep sublabels under ${PROMPT_BUDGETS.diagramSublabel}`,
        );
      if (n.group.length > LIMITS.diagramGroupLabel)
        out.push(
          `${where}: group of ${n.id} is ${n.group.length} characters; keep group names under ${PROMPT_BUDGETS.diagramGroup}`,
        );
    }
    return out;
  }

  blockAdvice(blocks: BlockIR[], where: string): string[] {
    const out: string[] = [];
    blocks.forEach((b, i) => {
      if (b.type === "diagram") out.push(...this.diagramAdvice(b.diagram, `${where}[${i}]`));
      if (b.type === "prose" || b.type === "aside") {
        const n = visibleLength(b.text);
        if (n > LIMITS.proseBlock)
          out.push(
            `${where}[${i}] is ${n} characters; split it into blocks of at most ${PROMPT_BUDGETS.proseWords} words`,
          );
      }
    });
    return out;
  }

  tokens(
    texts: string[],
    ids: { refs: Set<string>; claims: Set<string>; concepts: Set<string> },
    where: string,
  ): string[] {
    const out: string[] = [];
    for (const t of texts)
      for (const tok of extractTokens(t)) {
        const known =
          tok.kind === "ref" ? ids.refs : tok.kind === "claim" ? ids.claims : ids.concepts;
        if (!known.has(tok.id))
          out.push(
            `${where}: {{${tok.kind}:${tok.id}}} is used but no ${tok.kind} with id ${tok.id} is defined`,
          );
      }
    return out;
  }

  claims(claims: ClaimIR[], refIds: Set<string>, where: string): string[] {
    const out: string[] = [];
    for (const c of claims) {
      const ev = c.evidence;
      if (ev.level === "observed" && ev.sources.length === 0)
        out.push(
          `${where}: claim ${c.id} is "observed" but has no source; add one or downgrade it`,
        );
      if (ev.level !== "observed" && !ev.reasoning.trim())
        out.push(`${where}: claim ${c.id} is "${ev.level}" and needs reasoning`);
      for (const s of ev.sources) {
        if (s.kind === "code" || s.kind === "test" || s.kind === "doc") {
          if (!refIds.has(s.ref))
            out.push(`${where}: claim ${c.id} cites ${s.ref}, which is not one of your refs`);
        } else if (s.quote && !(this.corpus[s.kind] ?? "").includes(normalizeQuote(s.quote))) {
          out.push(
            `${where}: claim ${c.id} quotes "${s.quote.slice(0, 80)}", which is not verbatim in the ${s.kind}; quote exactly or use inferred`,
          );
        }
      }
    }
    return out;
  }

  quotes(quotes: { source: string; quote: string }[], where: string): string[] {
    return quotes
      .filter((q) => q.quote && !(this.corpus[q.source] ?? "").includes(normalizeQuote(q.quote)))
      .map((q) => `${where}: quote "${q.quote.slice(0, 80)}" is not verbatim in the ${q.source}`);
  }

  diagram(
    d: DiagramIR | null,
    conceptIds: Set<string>,
    where: string,
    maxNodes: number = LIMITS.diagramNodesMax,
  ): string[] {
    if (!d) return [];
    const out: string[] = [];
    const ids = new Set<string>();
    for (const n of d.nodes) {
      if (ids.has(n.id)) out.push(`${where}: duplicate node id ${n.id}`);
      ids.add(n.id);
      if (n.conceptId && !conceptIds.has(n.conceptId))
        out.push(`${where}: node ${n.id} links unknown concept ${n.conceptId}`);
    }
    if (d.nodes.length < LIMITS.diagramNodesMin || d.nodes.length > maxNodes)
      out.push(
        `${where}: a diagram needs ${LIMITS.diagramNodesMin}–${maxNodes} nodes (has ${d.nodes.length})`,
      );
    if (d.edges.length > LIMITS.diagramEdgesMax)
      out.push(`${where}: more than ${LIMITS.diagramEdgesMax} edges`);
    if (d.kind === "sequence" && d.nodes.length > LIMITS.sequenceParticipantsMax)
      out.push(
        `${where}: a sequence diagram has at most ${LIMITS.sequenceParticipantsMax} participants (has ${d.nodes.length}); keep the ones the flow needs, or make it a flow`,
      );
    for (const e of d.edges)
      if (!ids.has(e.from) || !ids.has(e.to))
        out.push(`${where}: edge ${e.from}→${e.to} points to a missing node`);
    return out;
  }

  blocks(blocks: BlockIR[], refIds: Set<string>, conceptIds: Set<string>, where: string): string[] {
    const out: string[] = [];
    blocks.forEach((b, i) => {
      if (b.type === "excerpt")
        for (const r of b.refs)
          if (!refIds.has(r))
            out.push(`${where}[${i}]: excerpt uses ${r}, which is not one of your refs`);
      if (b.type === "diagram") {
        if (!b.diagram) out.push(`${where}[${i}]: diagram block without a diagram`);
        else out.push(...this.diagram(b.diagram, conceptIds, `${where}[${i}]`));
      }
    });
    return out;
  }

  /** Line ids that exist in the inventory (for annotations). */
  lineExists(id: string): boolean {
    return indexInventory(this.inventory).lineById.has(id);
  }
}

/** A CodeRef keeping the stage-local id (for checking before renumbering). */
export function localRef(r: CodeRefIR): CodeRef {
  const isContext = r.fileId.startsWith("X");
  const ref: CodeRef = {
    id: /^R\d+$/.test(r.id) ? r.id : "R0",
    fileId: r.fileId,
    side: r.side,
    span: isContext
      ? {
          contextLines: {
            start: Number.parseInt(r.from, 10) || 1,
            end: Number.parseInt(r.to || r.from, 10) || 1,
          },
        }
      : { from: r.from, to: r.to || r.from },
    role: r.role,
  };
  if (!isContext && r.emphasis.length) ref.emphasis = r.emphasis;
  return ref;
}

export function blockTexts(blocks: BlockIR[]): string[] {
  return blocks.flatMap((b) => [b.text, b.diagram?.caption ?? ""]);
}
