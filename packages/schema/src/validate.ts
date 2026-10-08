import type { ChangeInventory } from "./inventory";
import { type InventoryIndex, indexInventory, resolveRef } from "./resolve";
import { extractTokens, richTextToPlain } from "./richtext";
import type { Block, ChangeStory, Claim, CodeRef, DiagramSpec } from "./story";

export interface Violation {
  code:
    | "UNKNOWN_ID"
    | "BAD_REF"
    | "COVERAGE"
    | "CLASSIFICATION"
    | "ORDER"
    | "EVIDENCE"
    | "TOKEN"
    | "DIAGRAM"
    | "LENGTH";
  path: string;
  message: string;
}

/**
 * Hard caps the reader is laid out for. Prompts ask for clearly less (the
 * pipeline's PROMPT_BUDGETS), so a normal answer never reaches them; text
 * over a cap is a cosmetic LENGTH problem the pipeline trims at assembly.
 * Lengths count visible characters (RichText tokens and markup excluded).
 */
export const LIMITS = {
  headline: 140,
  thesis: 240,
  bridge: 240,
  proseBlock: 1200,
  annotation: 240,
  diagramNodesMin: 2,
  diagramNodesMax: 14,
  diagramEdgesMax: 20,
  diagramLabel: 28,
  diagramSublabel: 40,
  /** The name of an application or service around its nodes. */
  diagramGroupLabel: 32,
  /** A sequence diagram's participants, side by side. */
  sequenceParticipantsMax: 8,
  emphasisPerRef: 12,
} as const;

/** Visible length of a RichText string (what the reader shows). */
export function visibleLength(text: string): number {
  return richTextToPlain(text).length;
}

/** Normalize text for verbatim-quote matching: whitespace, smart quotes, case. */
export function normalizeQuote(s: string): string {
  return s
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”‟]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Text sources a quote may come from, keyed by EvidenceSource.kind. */
export function quoteCorpus(story: Pick<ChangeStory, "meta">): Record<string, string> {
  const m = story.meta;
  return {
    "pr-description": normalizeQuote(`${m.title}\n${m.description ?? ""}`),
    "commit-message": normalizeQuote(
      m.commits.map((c) => `${c.subject}\n${c.body ?? ""}`).join("\n"),
    ),
    issue: normalizeQuote(m.linkedIssues.map((i) => `${i.title}\n${i.body ?? ""}`).join("\n")),
    "review-comment": "",
  };
}

/**
 * Validate a story against its inventory (Epic 03 invariants 1–9).
 * Returns [] when valid.
 */
export function validateStory(story: ChangeStory, inventory: ChangeInventory): Violation[] {
  const v: Violation[] = [];
  const idx = indexInventory(inventory, story.contextFiles);
  const push = (code: Violation["code"], path: string, message: string) =>
    v.push({ code, path, message });

  const conceptIds = new Set(story.concepts.map((c) => c.id));
  const allRefs: CodeRef[] = [...(story.storyRefs ?? []), ...story.concepts.flatMap((c) => c.refs)];
  const refIds = new Set<string>();
  for (const r of allRefs) {
    if (refIds.has(r.id)) push("UNKNOWN_ID", `refs.${r.id}`, `duplicate ref id ${r.id}`);
    refIds.add(r.id);
  }
  const allClaims: Claim[] = [
    ...(story.problem?.claims ?? []),
    ...(story.solution?.claims ?? []),
    ...story.concepts.flatMap((c) => c.claims),
  ];
  const claimIds = new Set(allClaims.map((c) => c.id));

  // 5. code refs resolve
  for (const r of allRefs) {
    const res = resolveRef(r, idx);
    if (!res.ok) push("BAD_REF", `refs.${r.id}`, res.error);
    if ((r.emphasis?.length ?? 0) > LIMITS.emphasisPerRef)
      push(
        "LENGTH",
        `refs.${r.id}.emphasis`,
        `more than ${LIMITS.emphasisPerRef} emphasized lines`,
      );
  }

  // 7. rich-text tokens resolve
  const checkText = (path: string, text: string | undefined, maxLen?: number) => {
    if (!text) return;
    for (const t of extractTokens(text)) {
      const ok =
        t.kind === "ref"
          ? refIds.has(t.id)
          : t.kind === "concept"
            ? conceptIds.has(t.id)
            : claimIds.has(t.id);
      if (!ok) push("TOKEN", path, `{{${t.kind}:${t.id}}} does not resolve`);
    }
    if (maxLen) tooLong(path, "text", text, maxLen);
  };
  /** LENGTH is cosmetic: the pipeline trims such text instead of failing the story. */
  const tooLong = (path: string, what: string, text: string, max: number) => {
    const n = visibleLength(text);
    if (n > max) push("LENGTH", path, `${what} is ${n} characters (limit ${max})`);
  };

  const checkBlocks = (path: string, blocks: Block[]) => {
    blocks.forEach((b, i) => {
      const p = `${path}[${i}]`;
      switch (b.type) {
        case "prose":
          checkText(p, b.text, LIMITS.proseBlock);
          break;
        case "aside":
          checkText(p, b.text, LIMITS.proseBlock);
          break;
        case "excerpt":
          for (const r of b.refs)
            if (!refIds.has(r)) push("UNKNOWN_ID", p, `excerpt ref ${r} unknown`);
          checkText(p, b.caption);
          break;
        case "diagram":
          checkDiagram(p, b.diagram);
          break;
        case "before-after":
          checkDiagram(`${p}.before`, b.value.before);
          checkDiagram(`${p}.after`, b.value.after);
          break;
      }
    });
  };

  // 8. diagrams
  const checkDiagram = (path: string, d: DiagramSpec) => {
    const ids = new Set<string>();
    for (const n of d.nodes) {
      if (ids.has(n.id)) push("DIAGRAM", path, `duplicate node id ${n.id}`);
      ids.add(n.id);
      if (n.label.length > LIMITS.diagramLabel)
        push("LENGTH", path, `label "${n.label}" is longer than ${LIMITS.diagramLabel} characters`);
      if (n.sublabel && n.sublabel.length > LIMITS.diagramSublabel)
        push(
          "LENGTH",
          path,
          `sublabel of ${n.id} is longer than ${LIMITS.diagramSublabel} characters`,
        );
      if (n.conceptId && !conceptIds.has(n.conceptId))
        push("UNKNOWN_ID", path, `node ${n.id} links unknown concept ${n.conceptId}`);
      if (n.codeRef && !refIds.has(n.codeRef))
        push("UNKNOWN_ID", path, `node ${n.id} links unknown ref ${n.codeRef}`);
    }
    if (d.nodes.length < LIMITS.diagramNodesMin || d.nodes.length > LIMITS.diagramNodesMax)
      push(
        "DIAGRAM",
        path,
        `diagram must have ${LIMITS.diagramNodesMin}–${LIMITS.diagramNodesMax} nodes`,
      );
    if (d.edges.length > LIMITS.diagramEdgesMax)
      push("DIAGRAM", path, `diagram has more than ${LIMITS.diagramEdgesMax} edges`);
    if (d.kind === "sequence" && d.nodes.length > LIMITS.sequenceParticipantsMax)
      push(
        "DIAGRAM",
        path,
        `a sequence diagram has at most ${LIMITS.sequenceParticipantsMax} participants`,
      );
    for (const e of d.edges) {
      if (!ids.has(e.from) || !ids.has(e.to))
        push("DIAGRAM", path, `edge ${e.from}→${e.to} references a missing node`);
    }
    const grouped = new Set<string>();
    for (const g of d.groups ?? []) {
      if (g.label.length > LIMITS.diagramGroupLabel)
        push(
          "LENGTH",
          path,
          `group "${g.label}" is longer than ${LIMITS.diagramGroupLabel} characters`,
        );
      for (const id of g.nodeIds) {
        if (!ids.has(id)) push("DIAGRAM", path, `group ${g.id} names a missing node ${id}`);
        else if (grouped.has(id)) push("DIAGRAM", path, `node ${id} is in two groups`);
        grouped.add(id);
      }
    }
    for (const g of d.groups ?? [])
      for (const n of g.nodeIds)
        if (!ids.has(n)) push("DIAGRAM", path, `group ${g.id} references missing node ${n}`);
    checkText(`${path}.caption`, d.caption);
  };

  // 6. evidence
  const corpus = quoteCorpus(story);
  const checkClaims = (path: string, claims: Claim[]) => {
    claims.forEach((c, i) => {
      const p = `${path}[${i}]`;
      checkText(p, c.text);
      const ev = c.evidence;
      if (ev.level === "observed" && ev.sources.length === 0)
        push("EVIDENCE", p, "observed claims need at least one source");
      if (ev.level !== "observed" && !ev.reasoning?.trim())
        push("EVIDENCE", p, `${ev.level} claims need reasoning`);
      for (const s of ev.sources) {
        if ("codeRef" in s) {
          if (!refIds.has(s.codeRef)) push("UNKNOWN_ID", p, `evidence ref ${s.codeRef} unknown`);
        } else if (s.quote && !(corpus[s.kind] ?? "").includes(normalizeQuote(s.quote))) {
          push("EVIDENCE", p, `quote not found verbatim in ${s.kind}: "${s.quote.slice(0, 60)}"`);
        }
      }
    });
  };

  // chapters
  tooLong("headline", "headline", story.headline, LIMITS.headline);
  if (story.problem) {
    checkText("problem.affected", story.problem.affected);
    checkBlocks("problem.body", story.problem.body);
    checkClaims("problem.claims", story.problem.claims);
  }
  if (story.solution) {
    checkBlocks("solution.body", story.solution.body);
    checkClaims("solution.claims", story.solution.claims);
    checkText("solution.whyItWorks", story.solution.whyItWorks);
    if (story.solution.beforeAfter) {
      checkDiagram("solution.beforeAfter.before", story.solution.beforeAfter.before);
      checkDiagram("solution.beforeAfter.after", story.solution.beforeAfter.after);
    }
  }

  // concepts: 1. ids, 2. coverage, 3. classification
  const placement = new Map<string, string[]>();
  const place = (unit: string, where: string) => {
    if (!idx.unitById.has(unit)) {
      push("UNKNOWN_ID", where, `unknown unit ${unit}`);
      return;
    }
    placement.set(unit, [...(placement.get(unit) ?? []), where]);
  };
  for (const c of story.concepts) {
    const p = `concepts.${c.id}`;
    for (const u of c.unitIds) place(u, `${p}.unitIds`);
    for (const u of c.supportingUnitIds) place(u, `${p}.supportingUnitIds`);
    for (const r of c.relations)
      if (!conceptIds.has(r.target))
        push("UNKNOWN_ID", `${p}.relations`, `unknown concept ${r.target}`);
    tooLong(`${p}.thesis`, "thesis", c.thesis, LIMITS.thesis);
    tooLong(`${p}.bridge.learned`, "bridge", c.bridge.learned, LIMITS.bridge);
    tooLong(`${p}.bridge.next`, "bridge", c.bridge.next ?? "", LIMITS.bridge);
    checkText(`${p}.why`, c.why);
    checkBlocks(`${p}.body`, c.body);
    checkClaims(`${p}.claims`, c.claims);
    const ownRefs = new Set(c.refs.map((r) => r.id));
    (c.presentation.annotations ?? []).forEach((a, i) => {
      if (!idx.lineById.has(a.at))
        push("UNKNOWN_ID", `${p}.presentation`, `annotation line ${a.at} unknown`);
      tooLong(`${p}.presentation.annotations[${i}]`, "note", a.text, LIMITS.annotation);
    });
    for (const r of c.presentation.tourOrder ?? [])
      if (!ownRefs.has(r))
        push("UNKNOWN_ID", `${p}.presentation.tourOrder`, `ref ${r} is not on this concept`);
  }
  for (const g of story.otherChanges) for (const u of g.unitIds) place(u, `otherChanges.${g.id}`);

  const unassigned: string[] = [];
  for (const u of inventory.units) {
    const where = placement.get(u.id) ?? [];
    if (where.length > 1)
      push("COVERAGE", `units.${u.id}`, `unit placed ${where.length} times: ${where.join(", ")}`);
    if (where.length === 0) unassigned.push(u.id);
  }
  if (story.status === "complete" && unassigned.length > 0)
    push("COVERAGE", "coverage", `unassigned units: ${unassigned.join(", ")}`);

  for (const [u, cls] of Object.entries(story.classification)) {
    if (!idx.unitById.has(u)) {
      push("UNKNOWN_ID", `classification.${u}`, `unknown unit ${u}`);
      continue;
    }
    const where = placement.get(u) ?? [];
    const inPrimary = where.some((w) => w.endsWith(".unitIds"));
    if (cls.tier === "meaningful" && !inPrimary && story.status === "complete")
      push(
        "CLASSIFICATION",
        `classification.${u}`,
        "meaningful unit is not the subject of any concept",
      );
    if (cls.tier === "other" && inPrimary)
      push(
        "CLASSIFICATION",
        `classification.${u}`,
        "unit classified 'other' is a concept's primary unit",
      );
  }

  // 4. teaching order
  const order = story.teachingOrder;
  if (
    order.length !== conceptIds.size ||
    new Set(order).size !== order.length ||
    order.some((c) => !conceptIds.has(c))
  )
    push("ORDER", "teachingOrder", "teachingOrder must be a permutation of the concept ids");
  const pos = new Map(order.map((c, i) => [c, i]));
  for (const c of story.concepts)
    for (const r of c.relations)
      if (r.kind === "requires" && (pos.get(r.target) ?? -1) > (pos.get(c.id) ?? -1))
        push("ORDER", `concepts.${c.id}`, `${c.id} requires ${r.target}, which comes later`);

  // synthesis
  if (story.synthesis) {
    const s = story.synthesis;
    checkText("synthesis.summary", s.summary);
    checkDiagram("synthesis.flow", s.flow);
    for (const k of s.answers.keyPieces)
      if (!conceptIds.has(k.conceptId))
        push("UNKNOWN_ID", "synthesis.answers.keyPieces", `unknown concept ${k.conceptId}`);
  }

  return v;
}

export function formatViolations(v: Violation[]): string {
  return v.map((x) => `- [${x.code}] ${x.path}: ${x.message}`).join("\n");
}

export type { InventoryIndex };
