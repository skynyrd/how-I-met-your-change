import { z } from "zod";

/**
 * Stable, content-derived identifiers (Epic 03, D3.2/D3.3).
 * Models never emit raw line numbers; they cite these IDs and the validator
 * resolves them against the inventory.
 *
 *   F3          changed file
 *   F3.H2       hunk 2 of file 3
 *   F3.H2.L14   line 14 (1-based, within the hunk's line list)
 *   U17         change unit
 *   X1          context file (unchanged file read for context)
 *   R5          code reference
 *   C3          concept
 */

export const FILE_ID = /^F\d+$/;
export const HUNK_ID = /^F\d+\.H\d+$/;
export const LINE_ID = /^F\d+\.H\d+\.L\d+$/;
export const UNIT_ID = /^U\d+$/;
export const CONTEXT_FILE_ID = /^X\d+$/;
export const REF_ID = /^R\d+$/;
export const CONCEPT_ID = /^C\d+$/;

export const FileId = z.string().regex(FILE_ID);
export const HunkId = z.string().regex(HUNK_ID);
export const LineId = z.string().regex(LINE_ID);
export const UnitId = z.string().regex(UNIT_ID);
export const ContextFileId = z.string().regex(CONTEXT_FILE_ID);
export const RefId = z.string().regex(REF_ID);
export const ConceptId = z.string().regex(CONCEPT_ID);

export type FileId = z.infer<typeof FileId>;
export type HunkId = z.infer<typeof HunkId>;
export type LineId = z.infer<typeof LineId>;
export type UnitId = z.infer<typeof UnitId>;
export type ContextFileId = z.infer<typeof ContextFileId>;
export type RefId = z.infer<typeof RefId>;
export type ConceptId = z.infer<typeof ConceptId>;

export const fileId = (n: number): FileId => `F${n}`;
export const hunkId = (file: number, hunk: number): HunkId => `F${file}.H${hunk}`;
export const lineId = (file: number, hunk: number, line: number): LineId =>
  `F${file}.H${hunk}.L${line}`;
export const unitId = (n: number): UnitId => `U${n}`;
export const contextFileId = (n: number): ContextFileId => `X${n}`;
export const refId = (n: number): RefId => `R${n}`;
export const conceptId = (n: number): ConceptId => `C${n}`;

export interface ParsedLineId {
  file: number;
  hunk: number;
  line: number;
}

export function parseLineId(id: string): ParsedLineId | null {
  const m = /^F(\d+)\.H(\d+)\.L(\d+)$/.exec(id);
  if (!m) return null;
  return { file: Number(m[1]), hunk: Number(m[2]), line: Number(m[3]) };
}

export function hunkOfLine(id: LineId): HunkId {
  return id.slice(0, id.lastIndexOf(".")) as HunkId;
}

export function fileOfHunk(id: HunkId): FileId {
  return id.slice(0, id.indexOf(".")) as FileId;
}
