import type { DiffBlock, Note } from "../walkthrough";

/**
 * A big step at a glance (pure): consecutive blocks of one file form a
 * group — the first shows the file, later hunks only how far they are from
 * the previous one — and an overview lists each file once.
 */

export interface GroupPlace {
  /** The first block of its file's run: the full file header. */
  first: boolean;
  /** Unchanged lines between this hunk and the previous one of the file, when known. */
  gap: number | null;
  /** The next block is another hunk of the same file (the two read as one card). */
  more?: true;
}

const sameRun = (a: DiffBlock | undefined, b: DiffBlock | undefined) =>
  !!a && !!b && a.path === b.path && a.context === b.context;

const lastNo = (b: DiffBlock, side: "old" | "new") => {
  for (let i = b.lines.length - 1; i >= 0; i--) {
    const l = b.lines[i]!;
    const no = side === "new" ? l.newNo : l.oldNo;
    if (no !== undefined) return no;
  }
  return undefined;
};
const firstNo = (b: DiffBlock, side: "old" | "new") => {
  for (const l of b.lines) {
    const no = side === "new" ? l.newNo : l.oldNo;
    if (no !== undefined) return no;
  }
  return undefined;
};

export function groupBlocks(blocks: readonly DiffBlock[]): Map<string, GroupPlace> {
  const out = new Map<string, GroupPlace>();
  blocks.forEach((b, i) => {
    const prev = blocks[i - 1];
    const more = sameRun(b, blocks[i + 1]) || undefined;
    if (!prev || !sameRun(prev, b)) {
      out.set(b.key, { first: true, gap: null, ...(more ? { more } : {}) });
      return;
    }
    let gap: number | null = null;
    for (const side of ["new", "old"] as const) {
      const end = lastNo(prev, side);
      const start = firstNo(b, side);
      if (end !== undefined && start !== undefined) {
        gap = start > end ? start - end - 1 : null;
        break;
      }
    }
    out.set(b.key, { first: false, gap, ...(more ? { more } : {}) });
  });
  return out;
}

export interface FileEntry {
  path: string;
  fileId: string;
  /** The first block of the file in the step. */
  firstBlock: string;
  additions: number;
  deletions: number;
  /** Note numbers on the file's blocks, in order. */
  notes: number[];
  /** Only unchanged code the model read. */
  context: boolean;
}

/** Each file of the step once, in the order it first appears. */
export function fileOverview(blocks: readonly DiffBlock[], notes: readonly Note[]): FileEntry[] {
  const byPath = new Map<string, FileEntry>();
  const blockPath = new Map(blocks.map((b) => [b.key, b.path]));
  for (const b of blocks) {
    let e = byPath.get(b.path);
    if (!e) {
      e = {
        path: b.path,
        fileId: b.fileId,
        firstBlock: b.key,
        additions: 0,
        deletions: 0,
        notes: [],
        context: true,
      };
      byPath.set(b.path, e);
    }
    if (!b.context) e.context = false;
    for (const l of b.lines) {
      if (l.kind === "add") e.additions++;
      else if (l.kind === "del") e.deletions++;
    }
  }
  for (const n of notes) {
    const path = blockPath.get(n.blockKey);
    if (path) byPath.get(path)?.notes.push(n.n);
  }
  return [...byPath.values()];
}
