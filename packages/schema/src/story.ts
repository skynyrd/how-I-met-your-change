import { z } from "zod";
import { ConceptId, ContextFileId, FileId, LineId, RefId, UnitId } from "./ids";
import { ChangeInventory, ContextFile } from "./inventory";
import { ChangeMeta, SourceRef } from "./source";

// ── taxonomy (Epic 01) ─────────────────────────────────────────────

export const SIGNIFICANCE_CATEGORIES = [
  // meaningful
  "user-facing",
  "business-logic",
  "architecture",
  "new-concept",
  "data-model",
  "api",
  "state",
  "security",
  "performance",
  "configuration",
  "test-behavioral",
  // supporting
  "helper",
  "adapter",
  "types",
  "plumbing",
  "error-handling",
] as const;
export const SignificanceCategory = z.enum(SIGNIFICANCE_CATEGORIES);
export type SignificanceCategory = z.infer<typeof SignificanceCategory>;

export const OTHER_CATEGORIES = [
  "formatting",
  "imports",
  "rename",
  "generated",
  "lockfile",
  "snapshot",
  "vendored",
  "binary",
  "boilerplate",
  "repetitive",
  "test-update",
  "dependency-bump",
  "docs",
  "minor-refactor",
  "other",
] as const;
export const OtherCategory = z.enum(OTHER_CATEGORIES);
export type OtherCategory = z.infer<typeof OtherCategory>;

export const Tier = z.enum(["meaningful", "supporting", "other"]);
export type Tier = z.infer<typeof Tier>;

// ── rich text ──────────────────────────────────────────────────────

/**
 * Constrained Markdown subset with inline tokens (D3.4):
 * paragraphs, *em*, **strong**, `code`, "- " lists,
 * {{ref:R5}}, {{concept:C3}}, {{claim:P2}}.
 */
export const RichText = z.string();
export type RichText = z.infer<typeof RichText>;

// ── code references ────────────────────────────────────────────────

export const CodeSpan = z.union([
  z.object({ from: LineId, to: LineId }),
  z.object({ unitId: UnitId }),
  z.object({
    contextLines: z.object({
      start: z.number().int().positive(),
      end: z.number().int().positive(),
    }),
  }),
]);
export type CodeSpan = z.infer<typeof CodeSpan>;

export const CodeRef = z.object({
  id: RefId,
  fileId: z.union([FileId, ContextFileId]),
  side: z.enum(["old", "new"]),
  span: CodeSpan,
  emphasis: z.array(LineId).optional(),
  role: z.enum(["primary", "supporting", "context", "test"]),
  label: z.string().optional(),
});
export type CodeRef = z.infer<typeof CodeRef>;

// ── evidence ───────────────────────────────────────────────────────

export const EvidenceLevel = z.enum(["observed", "inferred", "uncertain"]);
export type EvidenceLevel = z.infer<typeof EvidenceLevel>;

export const EvidenceSource = z.union([
  z.object({
    kind: z.enum(["pr-description", "commit-message", "issue", "review-comment"]),
    ref: z.string(),
    quote: z.string(),
  }),
  z.object({
    kind: z.enum(["code", "test", "doc"]),
    codeRef: RefId,
    quote: z.string().optional(),
  }),
]);
export type EvidenceSource = z.infer<typeof EvidenceSource>;

export const Evidence = z.object({
  level: EvidenceLevel,
  sources: z.array(EvidenceSource),
  reasoning: z.string().optional(),
});
export type Evidence = z.infer<typeof Evidence>;

export const Claim = z.object({
  id: z.string().regex(/^P\d+$/),
  text: RichText,
  evidence: Evidence,
});
export type Claim = z.infer<typeof Claim>;

// ── diagrams ───────────────────────────────────────────────────────

export const DiagramStatus = z.enum(["unchanged", "added", "removed", "changed", "failing"]);

/**
 * A diagram. In a `sequence` the nodes are the participants (left to right)
 * and the edges are the messages in time order; a message to itself is a
 * step inside one participant. `groups` are the applications, services or
 * libraries that own the nodes, drawn as labelled regions.
 */
export const DiagramSpec = z.object({
  id: z.string(),
  kind: z.enum(["flow", "architecture", "sequence", "state", "timeline"]),
  title: z.string().optional(),
  caption: RichText.optional(),
  nodes: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      sublabel: z.string().optional(),
      role: z.enum(["actor", "component", "data", "external", "state", "step"]).optional(),
      status: DiagramStatus.optional(),
      conceptId: ConceptId.optional(),
      codeRef: RefId.optional(),
    }),
  ),
  edges: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      label: z.string().optional(),
      status: DiagramStatus.optional(),
      style: z.enum(["sync", "async", "data"]).optional(),
    }),
  ),
  groups: z
    .array(z.object({ id: z.string(), label: z.string(), nodeIds: z.array(z.string()) }))
    .optional(),
});
export type DiagramSpec = z.infer<typeof DiagramSpec>;

export const BeforeAfter = z.object({
  before: DiagramSpec,
  after: DiagramSpec,
  morph: z.boolean(),
});
export type BeforeAfter = z.infer<typeof BeforeAfter>;

// ── blocks & chapters ──────────────────────────────────────────────

export const Block = z.discriminatedUnion("type", [
  z.object({ type: z.literal("prose"), text: RichText }),
  z.object({ type: z.literal("diagram"), diagram: DiagramSpec }),
  z.object({ type: z.literal("before-after"), value: BeforeAfter }),
  z.object({ type: z.literal("excerpt"), refs: z.array(RefId), caption: RichText.optional() }),
  z.object({
    type: z.literal("aside"),
    tone: z.enum(["note", "caveat", "evidence"]),
    text: RichText,
  }),
]);
export type Block = z.infer<typeof Block>;

export const ProblemChapter = z.object({
  headline: z.string(),
  perspective: z.enum(["end-user", "developer", "operator", "system", "unknown"]),
  affected: RichText,
  body: z.array(Block),
  claims: z.array(Claim),
  evidenceSummary: z.enum(["well-documented", "partially-documented", "undocumented"]),
});
export type ProblemChapter = z.infer<typeof ProblemChapter>;

export const SolutionChapter = z.object({
  headline: z.string(),
  body: z.array(Block),
  claims: z.array(Claim),
  beforeAfter: BeforeAfter.optional(),
  whyItWorks: RichText,
});
export type SolutionChapter = z.infer<typeof SolutionChapter>;

export const PresentationLayout = z.enum([
  "prose-then-excerpt",
  "diagram-then-excerpt",
  "code-stage",
  "before-after-code",
  "ref-tour",
  "diagram-only",
]);
export type PresentationLayout = z.infer<typeof PresentationLayout>;

export const PresentationDirective = z.object({
  layout: PresentationLayout,
  annotations: z.array(z.object({ at: LineId, text: z.string() })).optional(),
  dimUnrelated: z.boolean(),
  tourOrder: z.array(RefId).optional(),
});
export type PresentationDirective = z.infer<typeof PresentationDirective>;

export const RelationKind = z.enum([
  "requires",
  "enables",
  "tested-by",
  "replaces",
  "configures",
  "calls",
  "stores",
]);

export const ConceptRelation = z.object({
  kind: RelationKind,
  target: ConceptId,
  note: z.string().optional(),
});

export const Concept = z.object({
  id: ConceptId,
  title: z.string(),
  kicker: z.string().optional(),
  thesis: z.string(),
  significance: z.array(SignificanceCategory),
  body: z.array(Block),
  why: RichText,
  refs: z.array(CodeRef),
  unitIds: z.array(UnitId),
  supportingUnitIds: z.array(UnitId),
  relations: z.array(ConceptRelation),
  presentation: PresentationDirective,
  bridge: z.object({ learned: z.string(), next: z.string().optional() }),
  claims: z.array(Claim),
  suggestedQuestions: z.array(z.string()).optional(),
});
export type Concept = z.infer<typeof Concept>;

export const Synthesis = z.object({
  summary: RichText,
  flow: DiagramSpec,
  answers: z.object({
    problem: RichText,
    affected: RichText,
    solution: RichText,
    whyItWorks: RichText,
    keyPieces: z.array(z.object({ conceptId: ConceptId, oneLiner: z.string() })),
    connections: RichText,
    otherChanges: RichText,
  }),
});
export type Synthesis = z.infer<typeof Synthesis>;

export const OtherChangeGroup = z.object({
  id: z.string(),
  category: OtherCategory,
  label: z.string(),
  reason: z.string(),
  unitIds: z.array(UnitId),
  stats: z.object({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nonnegative(),
    deletions: z.number().int().nonnegative(),
  }),
});
export type OtherChangeGroup = z.infer<typeof OtherChangeGroup>;

export const UnitClassification = z.object({
  tier: Tier,
  category: z.union([SignificanceCategory, OtherCategory]),
  summary: z.string(),
  confidence: z.number().min(0).max(1),
});
export type UnitClassification = z.infer<typeof UnitClassification>;

export const InvestigationFinding = z.object({
  question: z.string(),
  answer: RichText,
  refs: z.array(RefId),
  evidence: Evidence,
});

export const StageRecord = z.object({
  name: z.string(),
  runner: z.string(),
  /** The model that was asked for (an alias such as "opus", or a full name). */
  model: z.string(),
  /** The model that actually answered, as reported by the runner ("claude-opus-5-5"). */
  servedModel: z.string().optional(),
  effort: z.string().optional(),
  durationMs: z.number(),
  /** Every input token the call processed, including those read from the prompt cache. */
  inputTokens: z.number().optional(),
  /** The part of inputTokens read back from the provider's prompt cache (cheaper). */
  cachedInputTokens: z.number().optional(),
  outputTokens: z.number().optional(),
  /** Model round trips (an answer, or a round of tool calls). */
  turns: z.number().optional(),
  /** The first answer needed the repair round (a second full call). */
  repaired: z.boolean().optional(),
  costUsd: z.number().optional(),
  costKind: z.enum(["metered", "subscription-estimate", "free"]).optional(),
  cached: z.boolean(),
  toolCalls: z.number().optional(),
});
export type StageRecord = z.infer<typeof StageRecord>;

export const STORY_SCHEMA_VERSION = 1 as const;

export const ChangeStory = z.object({
  schemaVersion: z.literal(STORY_SCHEMA_VERSION),
  id: z.string(),
  source: SourceRef,
  meta: ChangeMeta,
  status: z.enum(["running", "partial", "complete", "failed"]),
  shape: z.enum(["full", "compact"]).optional(),
  headline: z.string(),
  problem: ProblemChapter.optional(),
  solution: SolutionChapter.optional(),
  concepts: z.array(Concept),
  teachingOrder: z.array(ConceptId),
  orderingRationale: z.string().optional(),
  synthesis: Synthesis.optional(),
  otherChanges: z.array(OtherChangeGroup),
  classification: z.record(UnitId, UnitClassification),
  /** Refs used by problem/solution/synthesis chapters (concept refs live on concepts). */
  storyRefs: z.array(CodeRef).optional(),
  contextFiles: z.array(ContextFile),
  investigation: z
    .object({
      enabled: z.boolean(),
      toolCalls: z.number().int().nonnegative(),
      bytesRead: z.number().int().nonnegative(),
      findings: z.array(InvestigationFinding),
    })
    .optional(),
  coverage: z.object({
    totalUnits: z.number().int().nonnegative(),
    meaningful: z.number().int().nonnegative(),
    supporting: z.number().int().nonnegative(),
    other: z.number().int().nonnegative(),
    unassigned: z.array(UnitId),
  }),
  provenance: z.object({
    pipelineVersion: z.string(),
    generatedAt: z.string(),
    stages: z.array(StageRecord),
  }),
  warnings: z.array(z.object({ code: z.string(), message: z.string() })),
});
export type ChangeStory = z.infer<typeof ChangeStory>;

/** Context file with the retrieved text windows, for rendering. */
export const ContextFileWindow = z.object({
  fileId: ContextFileId,
  start: z.number().int().positive(),
  lines: z.array(z.string()),
});
export type ContextFileWindow = z.infer<typeof ContextFileWindow>;

export const DiffBundle = z.object({
  inventory: ChangeInventory,
  contextFiles: z.array(ContextFile),
  contextWindows: z.array(ContextFileWindow),
  unitToConcept: z.record(
    UnitId,
    z.object({ conceptId: ConceptId.optional(), tier: Tier, groupId: z.string().optional() }),
  ),
});
export type DiffBundle = z.infer<typeof DiffBundle>;
