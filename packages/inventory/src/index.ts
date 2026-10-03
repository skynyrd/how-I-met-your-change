// @himyc/inventory — deterministic change analysis (Epic 05).
export { type BuildOptions, buildInventory } from "./build";
export { detectLanguage, isCommentLine, isImportLine, isStrictImportLine } from "./language";
export {
  batchUnits,
  estimateTokens,
  type FormatOptions,
  formatUnit,
  isHardMechanical,
  type PackResult,
  packUnits,
  relevantSize,
} from "./pack";
export { parseUnifiedDiff, type RawFileDiff, type RawHunk, unquotePath } from "./parse";
export { fileSignals, parseGitAttributes } from "./signals";
