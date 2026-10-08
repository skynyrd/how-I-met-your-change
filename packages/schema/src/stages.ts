import { z } from "zod";
import { OTHER_CATEGORIES, SIGNIFICANCE_CATEGORIES } from "./story";

/**
 * Stage IRs (Epic 03 "Stage IRs", Epic 07). These are the schemas models are
 * asked to fill, so they stay inside the PORTABLE subset:
 *   objects, arrays, strings, numbers, booleans, enums — every property
 *   required (use "" / [] / null for absence), no regex patterns, no recursion.
 * IDs are plain strings here; semantic validation resolves them afterwards.
 */

const Str = z.string();
const Ids = z.array(z.string());

const EvidenceIR = z.object({
  level: z.enum(["observed", "inferred", "uncertain"]),
  sources: z.array(
    z.object({
      kind: z.enum([
        "pr-description",
        "commit-message",
        "issue",
        "review-comment",
        "code",
        "test",
        "doc",
      ]),
      ref: Str.describe("Issue ref / commit sha / 'pr' for text sources; a ref id (R…) for code"),
      quote: Str.describe("Verbatim quote from the source, or empty string"),
    }),
  ),
  reasoning: Str.describe("Required for inferred/uncertain claims; empty for observed"),
});

const ClaimIR = z.object({ id: Str, text: Str, evidence: EvidenceIR });

const CodeRefIR = z.object({
  id: Str.describe("R1, R2, … unique within your output"),
  fileId: Str.describe("F… for changed files, X… for context files"),
  side: z.enum(["old", "new"]),
  from: Str.describe("First line id (e.g. F3.H2.L4) — or for X files the start line number"),
  to: Str.describe("Last line id — or for X files the end line number"),
  emphasis: Ids.describe("Line ids to highlight; empty for none"),
  role: z.enum(["primary", "supporting", "context", "test"]),
  label: Str,
});

const DiagramIR = z.object({
  id: Str,
  kind: z.enum(["flow", "architecture", "sequence", "state", "timeline"]),
  title: Str,
  caption: Str,
  nodes: z.array(
    z.object({
      id: Str,
      label: Str,
      sublabel: Str,
      group: Str.describe(
        "The application, service or library that owns this node, as the code names it; empty for a person or when unknown",
      ),
      role: z.enum(["actor", "component", "data", "external", "state", "step"]),
      status: z.enum(["unchanged", "added", "removed", "changed", "failing"]),
      conceptId: Str.describe("C… or empty"),
    }),
  ),
  edges: z.array(
    z.object({
      from: Str,
      to: Str,
      label: Str,
      status: z.enum(["unchanged", "added", "removed", "changed", "failing"]),
      style: z.enum(["sync", "async", "data"]),
    }),
  ),
});

const BlockIR = z.object({
  type: z.enum(["prose", "excerpt", "aside", "diagram"]),
  text: Str.describe("prose/aside text (RichText); excerpt caption; empty for diagram"),
  refs: Ids.describe("ref ids for excerpt blocks; else empty"),
  tone: z.enum(["note", "caveat", "evidence", "none"]),
  diagram: DiagramIR.nullable(),
});

// S1 ─ classify
export const ClassifyOutput = z.object({
  units: z.array(
    z.object({
      unitId: Str,
      tier: z.enum(["meaningful", "supporting", "other"]),
      category: z.enum([...SIGNIFICANCE_CATEGORIES, ...OTHER_CATEGORIES]),
      summary: Str.describe("≤ 20 words, what this unit changes"),
      confidence: z.number(),
      rationale: Str,
    }),
  ),
});
export type ClassifyOutput = z.infer<typeof ClassifyOutput>;

// S2 ─ context brief
export const BriefOutput = z.object({
  statedProblem: Str.describe("What the humans say was wrong/missing; empty if not stated"),
  statedIntent: Str.describe("What the humans say the change does; empty if not stated"),
  quotes: z.array(
    z.object({
      source: z.enum(["pr-description", "commit-message", "issue"]),
      ref: Str,
      quote: Str,
    }),
  ),
  vocabulary: z.array(z.object({ term: Str, meaning: Str })),
  repoGist: Str.describe("One or two sentences on what this repository is"),
});
export type BriefOutput = z.infer<typeof BriefOutput>;

// S2b ─ investigation
export const InvestigationOutput = z.object({
  findings: z.array(
    z.object({ question: Str, answer: Str, refs: z.array(CodeRefIR), evidence: EvidenceIR }),
  ),
  priorBehavior: Str.describe("How the relevant code behaved before this change"),
  entryPoints: z.array(Str).describe("How the changed code is reached (callers, routes, jobs)"),
  openQuestions: z.array(Str),
});
export type InvestigationOutput = z.infer<typeof InvestigationOutput>;

// S3 ─ concepts
export const ConceptsOutput = z.object({
  concepts: z.array(
    z.object({
      id: Str.describe("C1, C2, …"),
      title: Str,
      kicker: Str,
      thesis: Str,
      significance: z.array(z.enum(SIGNIFICANCE_CATEGORIES)),
      unitIds: Ids,
      supportingUnitIds: Ids,
      relations: z.array(
        z.object({
          kind: z.enum([
            "requires",
            "enables",
            "tested-by",
            "replaces",
            "configures",
            "calls",
            "stores",
          ]),
          target: Str,
          note: Str,
        }),
      ),
    }),
  ),
  otherGroups: z.array(z.object({ category: z.enum(OTHER_CATEGORIES), unitIds: Ids, reason: Str })),
});
export type ConceptsOutput = z.infer<typeof ConceptsOutput>;

// S4 ─ problem
export const ProblemOutput = z.object({
  headline: Str,
  perspective: z.enum(["end-user", "developer", "operator", "system", "unknown"]),
  affected: Str,
  evidenceSummary: z.enum(["well-documented", "partially-documented", "undocumented"]),
  body: z.array(BlockIR),
  refs: z.array(CodeRefIR),
  claims: z.array(ClaimIR),
});
export type ProblemOutput = z.infer<typeof ProblemOutput>;

// S5 ─ solution
export const SolutionOutput = z.object({
  headline: Str,
  body: z.array(BlockIR),
  refs: z.array(CodeRefIR),
  claims: z.array(ClaimIR),
  before: DiagramIR.nullable(),
  after: DiagramIR.nullable(),
  whyItWorks: Str,
});
export type SolutionOutput = z.infer<typeof SolutionOutput>;

// S6 ─ teaching order
export const OrderOutput = z.object({
  teachingOrder: Ids,
  rationale: Str,
  bridges: z.array(z.object({ conceptId: Str, learned: Str, next: Str })),
});
export type OrderOutput = z.infer<typeof OrderOutput>;

// S7 ─ concept presentation (one concept per call)
export const PresentOutput = z.object({
  conceptId: Str,
  body: z.array(BlockIR),
  why: Str,
  refs: z.array(CodeRefIR),
  layout: z.enum([
    "prose-then-excerpt",
    "diagram-then-excerpt",
    "code-stage",
    "before-after-code",
    "ref-tour",
    "diagram-only",
  ]),
  annotations: z.array(z.object({ at: Str, text: Str })),
  tourOrder: Ids,
  claims: z.array(ClaimIR),
  suggestedQuestions: z.array(Str),
});
export type PresentOutput = z.infer<typeof PresentOutput>;

// S8 ─ synthesis
export const SynthesisOutput = z.object({
  summary: Str,
  flow: DiagramIR,
  answers: z.object({
    problem: Str,
    affected: Str,
    solution: Str,
    whyItWorks: Str,
    keyPieces: z.array(z.object({ conceptId: Str, oneLiner: Str })),
    connections: Str,
    otherChanges: Str,
  }),
});
export type SynthesisOutput = z.infer<typeof SynthesisOutput>;

// Follow-ups (D7.x): small calls that complete a stage's answer, instead of a
// second full call of the stage.

/** Notes for the diff blocks a step's walkthrough left without one. */
export const NotesOutput = z.object({
  annotations: z.array(z.object({ at: Str, text: Str })),
});
export type NotesOutput = z.infer<typeof NotesOutput>;

/** Shorter versions of texts that went past the reader's length caps. */
export const ShortenOutput = z.object({
  texts: z.array(z.object({ key: Str, text: Str })),
});
export type ShortenOutput = z.infer<typeof ShortenOutput>;

export const STAGE_SCHEMAS = {
  classify: ClassifyOutput,
  brief: BriefOutput,
  investigate: InvestigationOutput,
  concepts: ConceptsOutput,
  problem: ProblemOutput,
  solution: SolutionOutput,
  order: OrderOutput,
  present: PresentOutput,
  synthesis: SynthesisOutput,
  notes: NotesOutput,
  shorten: ShortenOutput,
} as const;
export type StageName = keyof typeof STAGE_SCHEMAS;
