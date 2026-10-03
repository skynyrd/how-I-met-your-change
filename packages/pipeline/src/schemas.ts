import {
  BriefOutput,
  ClassifyOutput,
  ConceptsOutput,
  InvestigationOutput,
  OrderOutput,
  PresentOutput,
  ProblemOutput,
  SolutionOutput,
  SynthesisOutput,
} from "@himyc/schema";
import { z } from "zod";

/**
 * Composite schemas for the v1 "compact" execution plan (Epic 07): fewer,
 * richer model calls, still split back into the per-stage IRs.
 */
export const TriageCall = z.object({ brief: BriefOutput, units: ClassifyOutput.shape.units });
export type TriageCall = z.infer<typeof TriageCall>;

export const ClassifyCall = ClassifyOutput;
export type ClassifyCall = z.infer<typeof ClassifyCall>;

export const InvestigateCall = InvestigationOutput;
export type InvestigateCall = z.infer<typeof InvestigateCall>;

export const StructureCall = z.object({
  concepts: ConceptsOutput.shape.concepts,
  order: OrderOutput,
});
export type StructureCall = z.infer<typeof StructureCall>;

export const NarrativeCall = z.object({
  headline: z.string(),
  problem: ProblemOutput,
  solution: SolutionOutput,
});
export type NarrativeCall = z.infer<typeof NarrativeCall>;

export const PresentCall = PresentOutput;
export type PresentCall = z.infer<typeof PresentCall>;

export const SynthesisCall = SynthesisOutput;
export type SynthesisCall = z.infer<typeof SynthesisCall>;

export type CodeRefIR = InvestigateCall["findings"][number]["refs"][number];
export type ClaimIR = NarrativeCall["problem"]["claims"][number];
export type BlockIR = NarrativeCall["problem"]["body"][number];
export type DiagramIR = SynthesisCall["flow"];
