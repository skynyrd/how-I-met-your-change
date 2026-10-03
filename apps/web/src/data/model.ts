import {
  type ChangeStory,
  type Claim,
  type CodeRef,
  type Concept,
  type DiffBundle,
  type DiffLine,
  type InventoryIndex,
  indexInventory,
  type ResolvedRef,
  resolveRef,
  type Tier,
} from "@himyc/schema";

export type ChapterKind = "title" | "problem" | "solution" | "concept" | "synthesis" | "other";

export interface Chapter {
  id: string; // DOM id / URL fragment
  kind: ChapterKind;
  numeral: string; // "01", "02", … ("" for title/other)
  kicker: string;
  title: string;
  concept?: Concept;
}

/** Everything the UI derives from a story + bundle, computed once (pure). */
export class StoryModel {
  readonly idx: InventoryIndex;
  readonly refs = new Map<string, CodeRef>();
  readonly concepts = new Map<string, Concept>();
  readonly claims = new Map<string, Claim>();
  readonly chapters: Chapter[];
  private readonly resolved = new Map<string, ResolvedRef | null>();
  private readonly contextText = new Map<string, Map<number, string>>();

  constructor(
    readonly story: ChangeStory,
    readonly bundle: DiffBundle,
  ) {
    this.idx = indexInventory(bundle.inventory, bundle.contextFiles);
    for (const r of story.storyRefs ?? []) this.refs.set(r.id, r);
    for (const c of story.concepts) {
      this.concepts.set(c.id, c);
      for (const r of c.refs) this.refs.set(r.id, r);
    }
    for (const c of [
      ...(story.problem?.claims ?? []),
      ...(story.solution?.claims ?? []),
      ...story.concepts.flatMap((x) => x.claims),
    ])
      this.claims.set(c.id, c);
    for (const w of bundle.contextWindows) {
      const m = this.contextText.get(w.fileId) ?? new Map<number, string>();
      for (const [i, l] of w.lines.entries()) m.set(w.start + i, l);
      this.contextText.set(w.fileId, m);
    }
    this.chapters = this.buildChapters();
  }

  private buildChapters(): Chapter[] {
    const s = this.story;
    const out: Chapter[] = [
      { id: "start", kind: "title", numeral: "", kicker: "", title: s.headline },
    ];
    let n = 0;
    const num = () => String(++n).padStart(2, "0");
    if (s.problem)
      out.push({
        id: "problem",
        kind: "problem",
        numeral: num(),
        kicker: "The problem",
        title: s.problem.headline,
      });
    if (s.solution)
      out.push({
        id: "solution",
        kind: "solution",
        numeral: num(),
        kicker: "The solution",
        title: s.solution.headline,
      });
    for (const id of s.teachingOrder) {
      const c = this.concepts.get(id);
      if (c)
        out.push({
          id: `c-${c.id}`,
          kind: "concept",
          numeral: num(),
          kicker: c.kicker ?? "",
          title: c.title,
          concept: c,
        });
    }
    if (s.synthesis)
      out.push({
        id: "fits",
        kind: "synthesis",
        numeral: num(),
        kicker: "How it fits together",
        title: "How it fits together",
      });
    out.push({
      id: "other",
      kind: "other",
      numeral: "",
      kicker: "Appendix",
      title: "Other changes",
    });
    return out;
  }

  chapterOfConcept(conceptId: string): Chapter | undefined {
    return this.chapters.find((c) => c.concept?.id === conceptId);
  }

  resolve(refId: string): ResolvedRef | null {
    if (!this.resolved.has(refId)) {
      const ref = this.refs.get(refId);
      const res = ref ? resolveRef(ref, this.idx) : null;
      this.resolved.set(refId, res?.ok ? res.value : null);
    }
    return this.resolved.get(refId)!;
  }

  /** Lines to display for a resolved ref: [lineNo, text, kind] on the ref's side. */
  linesOf(r: ResolvedRef): DisplayLine[] {
    if (r.isContext) {
      const m = this.contextText.get(r.ref.fileId) ?? new Map();
      const out: DisplayLine[] = [];
      for (let n = r.startLine; n <= r.endLine; n++)
        out.push({ id: `${r.ref.fileId}:${n}`, no: n, text: m.get(n) ?? "", kind: "context" });
      return out;
    }
    return r.lines
      .filter((l) => (r.side === "new" ? l.kind !== "del" : l.kind !== "add"))
      .map((l) => ({
        id: l.id,
        no: (r.side === "new" ? l.newNo : l.oldNo) ?? 0,
        text: l.text,
        kind: l.kind,
      }));
  }

  /** Before/after pair for one concept (used by before-after-code). */
  sidePair(c: Concept): { before?: ResolvedRef; after?: ResolvedRef } {
    const rs = c.refs.map((r) => this.resolve(r.id)).filter((r): r is ResolvedRef => !!r);
    const before = rs.find((r) => r.side === "old");
    const after = rs.find((r) => r.side === "new" && r.ref.role !== "test");
    return { ...(before ? { before } : {}), ...(after ? { after } : {}) };
  }

  unitTier(unitId: string): { tier: Tier; conceptId?: string; groupId?: string } | undefined {
    return this.bundle.unitToConcept[unitId];
  }

  /** The most significant tier among a file's units, and the concepts it feeds. */
  fileRole(fileId: string): { tier: Tier; conceptIds: string[]; groupIds: string[] } {
    const units = this.bundle.inventory.units.filter((u) => u.fileId === fileId);
    const info = units.map((u) => this.unitTier(u.id)).filter((x) => !!x);
    const order: Tier[] = ["meaningful", "supporting", "other"];
    const tier = order.find((t) => info.some((i) => i.tier === t)) ?? "other";
    return {
      tier,
      conceptIds: [...new Set(info.map((i) => i.conceptId).filter((x): x is string => !!x))],
      groupIds: [...new Set(info.map((i) => i.groupId).filter((x): x is string => !!x))],
    };
  }

  /** Unit owning a diff line. */
  unitOfLine(lineId: string): string | undefined {
    return this.bundle.inventory.units.find((u) => u.lineIds.includes(lineId))?.id;
  }

  languageOf(path: string): string {
    const file = this.bundle.inventory.files.find((f) => f.path === path);
    return file?.language ?? "text";
  }

  /** Short citation for a ref: "keys.ts:7–9". */
  refLabel(refId: string): string {
    const r = this.resolve(refId);
    if (!r) return refId;
    const base = r.path.split("/").pop() ?? r.path;
    const lines = r.startLine === r.endLine ? `${r.startLine}` : `${r.startLine}–${r.endLine}`;
    return `${base}:${lines}${r.side === "old" && !r.isContext ? " before" : ""}`;
  }

  conceptLabel(conceptId: string): string {
    const ch = this.chapterOfConcept(conceptId);
    return ch ? `${ch.numeral} · ${ch.title}` : conceptId;
  }

  get stats() {
    const inv = this.bundle.inventory;
    const storyFiles = new Set<string>();
    const otherFiles = new Set<string>();
    for (const f of inv.files)
      (this.fileRole(f.id).tier === "other" ? otherFiles : storyFiles).add(f.id);
    const otherLines = this.story.otherChanges.reduce(
      (a, g) => a + g.stats.additions + g.stats.deletions,
      0,
    );
    return {
      ...inv.stats,
      files: inv.files.length,
      storyFiles: storyFiles.size,
      otherFiles: otherFiles.size,
      otherLines,
    };
  }
}

export interface DisplayLine {
  id: string;
  no: number;
  text: string;
  kind: DiffLine["kind"];
}
