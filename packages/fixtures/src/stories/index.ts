import type { ChangeStory } from "@himyc/schema";
import type { FixtureStory } from "../story-kit";
import { paginationFix } from "./pagination-fix";
import { retryIdempotency } from "./retry-idempotency";

export const STORY_BUILDERS: Record<string, () => Promise<FixtureStory>> = {
  "retry-idempotency": retryIdempotency,
  "pagination-fix": paginationFix,
};

/**
 * A "partial" variant of the reference story: what the UI sees mid-generation
 * or after a failed stage (progressive rendering, degraded chapters).
 */
export async function partialVariant(): Promise<FixtureStory> {
  const full = await retryIdempotency();
  const story: ChangeStory = structuredClone(full.story);
  story.id = "fixture-retry-idempotency-partial";
  story.status = "partial";
  delete story.synthesis;
  const c4 = story.concepts.find((c) => c.id === "C4")!;
  c4.body = [
    { type: "prose", text: c4.thesis },
    { type: "excerpt", refs: c4.refs.map((r) => r.id) },
  ];
  c4.claims = [];
  delete c4.suggestedQuestions;
  story.warnings = [
    {
      code: "CONCEPT_FAILED",
      message:
        "Step “A timeout, then a harmless retry” could not be written in full; showing its code with a short summary.",
    },
    { code: "SYNTHESIS_FAILED", message: "The closing synthesis could not be written reliably." },
  ];
  return {
    ...full,
    name: "retry-idempotency-partial",
    description: "The reference story with a degraded step and no synthesis",
    story,
  };
}
