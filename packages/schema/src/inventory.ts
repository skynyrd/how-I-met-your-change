import { z } from "zod";
import { ContextFileId, FileId, HunkId, LineId, UnitId } from "./ids";

export const MECHANICAL_SIGNALS = [
  "lockfile",
  "generated",
  "vendored",
  "minified",
  "snapshot",
  "binary",
  "whitespace-only",
  "import-only",
  "rename-only",
  "moved-code",
  "comment-only",
  "repetitive-pattern",
  "dependency-version",
  "test-file",
  "docs-file",
  "config-file",
] as const;
export const MechanicalSignal = z.enum(MECHANICAL_SIGNALS);
export type MechanicalSignal = z.infer<typeof MechanicalSignal>;

/** Signals that send a unit straight to "Other changes" without a model call (Epic 05, D5.1). */
export const HARD_MECHANICAL: ReadonlySet<MechanicalSignal> = new Set([
  "lockfile",
  "generated",
  "vendored",
  "minified",
  "binary",
  "snapshot",
]);

export const SignalNote = z.object({
  signal: MechanicalSignal,
  reason: z.string(),
});
export type SignalNote = z.infer<typeof SignalNote>;

export const FileStatus = z.enum([
  "added",
  "modified",
  "deleted",
  "renamed",
  "copied",
  "mode-changed",
]);
export type FileStatus = z.infer<typeof FileStatus>;

export const ChangedFile = z.object({
  id: FileId,
  path: z.string(),
  oldPath: z.string().optional(),
  status: FileStatus,
  language: z.string().optional(),
  isBinary: z.boolean(),
  additions: z.number().int().nonnegative(),
  deletions: z.number().int().nonnegative(),
  similarity: z.number().optional(),
  oldMode: z.string().optional(),
  newMode: z.string().optional(),
  signals: z.array(SignalNote),
});
export type ChangedFile = z.infer<typeof ChangedFile>;

export const DiffLineKind = z.enum(["context", "add", "del"]);
export type DiffLineKind = z.infer<typeof DiffLineKind>;

export const DiffLine = z.object({
  id: LineId,
  kind: DiffLineKind,
  oldNo: z.number().int().positive().optional(),
  newNo: z.number().int().positive().optional(),
  text: z.string(),
  noNewlineAtEof: z.boolean().optional(),
});
export type DiffLine = z.infer<typeof DiffLine>;

export const Hunk = z.object({
  id: HunkId,
  fileId: FileId,
  header: z.string(),
  oldStart: z.number().int().nonnegative(),
  oldLines: z.number().int().nonnegative(),
  newStart: z.number().int().nonnegative(),
  newLines: z.number().int().nonnegative(),
  lines: z.array(DiffLine),
});
export type Hunk = z.infer<typeof Hunk>;

export const SymbolKind = z.enum([
  "function",
  "method",
  "class",
  "type",
  "const",
  "module",
  "other",
]);

export const ChangeUnit = z.object({
  id: UnitId,
  fileId: FileId,
  hunkIds: z.array(HunkId),
  /** Changed (add/del) lines only. */
  lineIds: z.array(LineId),
  symbol: z
    .object({
      name: z.string(),
      kind: SymbolKind,
      side: z.enum(["old", "new", "both"]),
    })
    .optional(),
  signals: z.array(SignalNote),
  /** Units that share an identical normalized edit shape (D5.4). */
  clusterId: z.string().optional(),
  stats: z.object({
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
});
export type ChangeUnit = z.infer<typeof ChangeUnit>;

export const ChangeInventory = z.object({
  version: z.literal(1),
  files: z.array(ChangedFile),
  hunks: z.array(Hunk),
  units: z.array(ChangeUnit),
  stats: z.object({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
});
export type ChangeInventory = z.infer<typeof ChangeInventory>;

/** An unchanged file read for context (deterministic retrieval or investigation, Q8). */
export const ContextFile = z.object({
  id: ContextFileId,
  path: z.string(),
  side: z.enum(["old", "new"]),
  ranges: z.array(
    z.object({ start: z.number().int().positive(), end: z.number().int().positive() }),
  ),
  via: z.enum(["retrieval", "investigation"]),
});
export type ContextFile = z.infer<typeof ContextFile>;
