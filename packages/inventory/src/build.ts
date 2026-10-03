import {
  type ChangedFile,
  type ChangeInventory,
  type ChangeUnit,
  type DiffLine,
  fileId,
  type Hunk,
  hunkId,
  lineId,
  type SignalNote,
  unitId,
} from "@himyc/schema";
import { detectLanguage, isCommentLine, isImportLine, isStrictImportLine } from "./language";
import { parseUnifiedDiff, type RawFileDiff } from "./parse";
import { fileSignals, parseGitAttributes } from "./signals";

export interface BuildOptions {
  /** Read a file's text at a side (for generated-marker detection). Optional. */
  readHead?: (path: string, side: "old" | "new") => Promise<string | null>;
  /** Contents of the head tree's .gitattributes, if any. */
  gitattributes?: string;
}

const MOVED_MIN_LINES = 3;
const REPETITIVE_MIN_UNITS = 3;

export async function buildInventory(
  diffText: string,
  opts: BuildOptions = {},
): Promise<ChangeInventory> {
  const raws = parseUnifiedDiff(diffText).sort((a, b) =>
    pathOf(a) < pathOf(b) ? -1 : pathOf(a) > pathOf(b) ? 1 : 0,
  );
  const attributes = opts.gitattributes ? parseGitAttributes(opts.gitattributes) : undefined;

  const files: ChangedFile[] = [];
  const hunks: Hunk[] = [];
  const units: ChangeUnit[] = [];
  let unitCounter = 0;

  for (const [fi, raw] of raws.entries()) {
    const fNum = fi + 1;
    const path = pathOf(raw);
    const language = detectLanguage(path);
    let head: string | undefined;
    if (opts.readHead && !raw.isBinary) {
      const side = raw.status === "deleted" ? "old" : "new";
      const text = await opts
        .readHead(side === "old" ? (raw.oldPath ?? path) : path, side)
        .catch(() => null);
      if (text) head = text.split("\n", 20).join("\n");
    }
    const fSignals = fileSignals({ path, raw, head, attributes });

    let additions = 0;
    let deletions = 0;
    const fileHunks: Hunk[] = raw.hunks.map((h, hi) => {
      let oldNo = h.oldStart;
      let newNo = h.newStart;
      const lines: DiffLine[] = h.lines.map((l, li) => {
        const line: DiffLine = { id: lineId(fNum, hi + 1, li + 1), kind: l.kind, text: l.text };
        if (l.kind !== "add") line.oldNo = oldNo++;
        if (l.kind !== "del") line.newNo = newNo++;
        if (l.kind === "add") additions++;
        if (l.kind === "del") deletions++;
        if (l.noNewlineAtEof) line.noNewlineAtEof = true;
        return line;
      });
      return {
        id: hunkId(fNum, hi + 1),
        fileId: fileId(fNum),
        header: h.header,
        oldStart: h.oldStart,
        oldLines: h.oldLines,
        newStart: h.newStart,
        newLines: h.newLines,
        lines,
      };
    });

    const file: ChangedFile = {
      id: fileId(fNum),
      path,
      status: raw.status,
      isBinary: raw.isBinary,
      additions,
      deletions,
      signals: fSignals,
    };
    if (raw.oldPath && raw.oldPath !== path) file.oldPath = raw.oldPath;
    if (language) file.language = language;
    if (raw.similarity !== undefined) file.similarity = raw.similarity;
    if (raw.oldMode) file.oldMode = raw.oldMode;
    if (raw.newMode) file.newMode = raw.newMode;
    files.push(file);
    hunks.push(...fileHunks);

    if (fileHunks.length === 0) {
      // binary, rename-only, mode-only: one file-level unit so coverage stays total
      units.push({
        id: unitId(++unitCounter),
        fileId: file.id,
        hunkIds: [],
        lineIds: [],
        signals: [...fSignals],
        stats: { additions: 0, deletions: 0 },
      });
      continue;
    }

    // D5.2 fallback: one unit per hunk (symbol-level splitting arrives with tree-sitter).
    raw.hunks.forEach((rh, hi) => {
      const h = fileHunks[hi]!;
      const changed = h.lines.filter((l) => l.kind !== "context");
      const unit: ChangeUnit = {
        id: unitId(++unitCounter),
        fileId: file.id,
        hunkIds: [h.id],
        lineIds: changed.map((l) => l.id),
        signals: [...fSignals, ...hunkSignals(changed, language)],
        stats: {
          additions: changed.filter((l) => l.kind === "add").length,
          deletions: changed.filter((l) => l.kind === "del").length,
        },
      };
      if (rh.section) unit.symbol = { name: rh.section, kind: "other", side: "both" };
      units.push(unit);
    });
  }

  const lineIndex = new Map(hunks.flatMap((h) => h.lines.map((l) => [l.id, l] as const)));
  markMovedCode(units, lineIndex);
  markRepetitive(units, lineIndex);

  return {
    version: 1,
    files,
    hunks,
    units,
    stats: {
      files: files.length,
      additions: files.reduce((a, f) => a + f.additions, 0),
      deletions: files.reduce((a, f) => a + f.deletions, 0),
    },
  };
}

function pathOf(raw: RawFileDiff): string {
  return raw.newPath ?? raw.oldPath ?? "(unknown)";
}

function hunkSignals(changed: DiffLine[], language: string | undefined): SignalNote[] {
  const out: SignalNote[] = [];
  if (changed.length === 0) return out;
  const del = changed.filter((l) => l.kind === "del").map((l) => l.text);
  const add = changed.filter((l) => l.kind === "add").map((l) => l.text);
  const squash = (xs: string[]) => xs.join("").replace(/\s+/g, "");
  if (squash(del) === squash(add)) {
    out.push({ signal: "whitespace-only", reason: "Only whitespace/formatting changed" });
    return out;
  }
  const nonBlank = changed.filter((l) => l.text.trim() !== "");
  if (nonBlank.length > 0 && nonBlank.every((l) => isCommentLine(l.text, language)))
    out.push({ signal: "comment-only", reason: "Only comments changed" });
  if (
    changed.every((l) => isImportLine(l.text, language)) &&
    changed.some((l) => isStrictImportLine(l.text, language))
  )
    out.push({ signal: "import-only", reason: "Only import statements changed" });
  return out;
}

/** Normalized contiguous runs of a given kind within a unit. */
function runs(unit: ChangeUnit, lines: Map<string, DiffLine>, kind: "add" | "del"): string[][] {
  const out: string[][] = [];
  let cur: string[] = [];
  let prevIdx = -2;
  unit.lineIds.forEach((id, i) => {
    const l = lines.get(id)!;
    if (l.kind === kind && i === prevIdx + 1 && cur.length) cur.push(l.text.trim());
    else if (l.kind === kind) {
      if (cur.length) out.push(cur);
      cur = [l.text.trim()];
    }
    if (l.kind === kind) prevIdx = i;
  });
  if (cur.length) out.push(cur);
  return out.map((r) => r.filter((t) => t !== "")).filter((r) => r.length >= MOVED_MIN_LINES);
}

function markMovedCode(units: ChangeUnit[], lines: Map<string, DiffLine>) {
  const deleted = new Map<string, ChangeUnit[]>();
  for (const u of units) for (const r of runs(u, lines, "del")) push(deleted, r.join("\n"), u);
  for (const u of units) {
    for (const r of runs(u, lines, "add")) {
      const key = r.join("\n");
      for (const other of deleted.get(key) ?? []) {
        if (other === u) continue;
        const reason = "Code moved between locations without changes";
        addSignal(u, { signal: "moved-code", reason });
        addSignal(other, { signal: "moved-code", reason });
      }
    }
  }
}

function markRepetitive(units: ChangeUnit[], lines: Map<string, DiffLine>) {
  const byShape = new Map<string, ChangeUnit[]>();
  for (const u of units) {
    if (u.lineIds.length === 0) continue;
    const shape = u.lineIds
      .map((id) => {
        const l = lines.get(id)!;
        return `${l.kind === "add" ? "+" : "-"}${l.text.trim()}`;
      })
      .join("\n");
    push(byShape, shape, u);
  }
  let cluster = 0;
  for (const group of byShape.values()) {
    const files = new Set(group.map((u) => u.fileId));
    if (group.length < REPETITIVE_MIN_UNITS || files.size < 2) continue;
    const id = `K${++cluster}`;
    for (const u of group) {
      u.clusterId = id;
      addSignal(u, {
        signal: "repetitive-pattern",
        reason: `Same edit repeated in ${group.length} places across ${files.size} files`,
      });
    }
  }
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V) {
  const arr = m.get(k);
  if (arr) arr.push(v);
  else m.set(k, [v]);
}

function addSignal(u: ChangeUnit, s: SignalNote) {
  if (!u.signals.some((x) => x.signal === s.signal)) u.signals.push(s);
}
