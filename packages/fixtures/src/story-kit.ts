import { buildInventory } from "@himyc/inventory";
import type {
  ChangeInventory,
  ChangeStory,
  CodeRef,
  ContextFile,
  ContextFileWindow,
  DiffBundle,
  LineId,
  UnitClassification,
} from "@himyc/schema";
import { type FileSpec, FixtureRepo } from "./git-repo";

/**
 * Helpers for hand-authoring fixture stories against a real diff: find ids by
 * content, never by hard-coded numbers, so fixtures survive inventory changes.
 */
export class StoryKit {
  private constructor(
    readonly repo: FixtureRepo,
    readonly inventory: ChangeInventory,
    readonly baseSha: string,
    readonly headSha: string,
  ) {}

  static async create(
    base: Record<string, FileSpec>,
    head: Record<string, FileSpec>,
    message: string,
  ) {
    const repo = new FixtureRepo();
    const baseSha = repo.commit("base", base);
    const headSha = repo.commit(message, head);
    const inventory = await buildInventory(repo.diff(baseSha, headSha));
    return new StoryKit(repo, inventory, baseSha, headSha);
  }

  file(path: string) {
    const f = this.inventory.files.find((x) => x.path === path);
    if (!f) throw new Error(`fixture: no changed file ${path}`);
    return f;
  }

  units(path: string): string[] {
    const id = this.file(path).id;
    return this.inventory.units.filter((u) => u.fileId === id).map((u) => u.id);
  }

  /**
   * The diff line in `path` whose text contains `needle`: the first match on
   * the side, optionally at or after line `after`. A leading "=" means the
   * trimmed line must equal the rest exactly.
   */
  line(path: string, needle: string, side: "old" | "new" = "new", after?: LineId): LineId {
    const id = this.file(path).id;
    const lines = this.inventory.hunks.filter((x) => x.fileId === id).flatMap((h) => h.lines);
    const start = after ? lines.findIndex((l) => l.id === after) : 0;
    for (const l of lines.slice(Math.max(0, start))) {
      const onSide = side === "new" ? l.kind !== "del" : l.kind !== "add";
      const hit = needle.startsWith("=")
        ? l.text.trim() === needle.slice(1)
        : l.text.includes(needle);
      if (onSide && hit) return l.id;
    }
    throw new Error(`fixture: no ${side} line containing ${JSON.stringify(needle)} in ${path}`);
  }

  ref(
    id: string,
    path: string,
    from: string,
    to: string,
    opts: {
      side?: "old" | "new";
      emphasis?: string[];
      role?: CodeRef["role"];
      label?: string;
    } = {},
  ): CodeRef {
    const side = opts.side ?? "new";
    const fromId = this.line(path, from, side);
    const ref: CodeRef = {
      id,
      fileId: this.file(path).id,
      side,
      span: { from: fromId, to: this.line(path, to, side, fromId) },
      role: opts.role ?? "primary",
    };
    if (opts.emphasis) ref.emphasis = opts.emphasis.map((n) => this.line(path, n, side, fromId));
    if (opts.label) ref.label = opts.label;
    return ref;
  }

  /** Read an unchanged file at base/head and register a context window (X id). */
  context(
    id: string,
    path: string,
    side: "old" | "new",
    start: number,
    end: number,
  ): { file: ContextFile; window: ContextFileWindow } {
    const sha = side === "old" ? this.baseSha : this.headSha;
    const text = this.repo.git("show", `${sha}:${path}`);
    const lines = text.split("\n");
    return {
      file: { id, path, side, ranges: [{ start, end }], via: "investigation" },
      window: { fileId: id, start, lines: lines.slice(start - 1, end) },
    };
  }

  classify(
    entries: [paths: string[], cls: UnitClassification][],
  ): Record<string, UnitClassification> {
    const out: Record<string, UnitClassification> = {};
    for (const [paths, cls] of entries)
      for (const p of paths) for (const u of this.units(p)) out[u] = cls;
    return out;
  }

  bundle(story: ChangeStory, windows: ContextFileWindow[]): DiffBundle {
    const unitToConcept: DiffBundle["unitToConcept"] = {};
    for (const c of story.concepts) {
      for (const u of c.unitIds) unitToConcept[u] = { conceptId: c.id, tier: "meaningful" };
      for (const u of c.supportingUnitIds)
        unitToConcept[u] = { conceptId: c.id, tier: "supporting" };
    }
    for (const g of story.otherChanges)
      for (const u of g.unitIds) unitToConcept[u] = { tier: "other", groupId: g.id };
    return {
      inventory: this.inventory,
      contextFiles: story.contextFiles,
      contextWindows: windows,
      unitToConcept,
    };
  }

  dispose() {
    this.repo.dispose();
  }
}

export interface FixtureStory {
  name: string;
  description: string;
  story: ChangeStory;
  bundle: DiffBundle;
}
