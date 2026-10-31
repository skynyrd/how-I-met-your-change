// Contextual questions (Epic 12): what the model is told about the step in
// focus, and how an answer comes back. Uses the committed reference story.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type FakeHandler, FakeRunner, ModelRouter, type ToolCallRecord } from "@himyc/models";
import type { ChangeStory, DiffBundle } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { answerQuestion, QUESTION_SYSTEM, questionContext, type RepoReader } from "../src";

const fixture = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "..", "..", "fixtures", "data", "retry-idempotency.json"),
    "utf8",
  ),
) as { story: ChangeStory; bundle: DiffBundle };
const story = () => structuredClone(fixture.story);
const bundle = fixture.bundle;

/** The body of one <section> of the context. */
function section(text: string, name: string): string | undefined {
  const m = new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(text);
  return m?.[1];
}
/** Unit ids whose code the context shows. */
const unitsShown = (text: string) =>
  [...(section(text, "code") ?? "").matchAll(/^### (U\d+)/gm)].map((m) => m[1]);

describe("questionContext", () => {
  it("always tells the change and the whole story briefly", () => {
    const ctx = questionContext({ story: story(), bundle });
    expect(section(ctx, "change")).toContain("Title: ");
    const overview = section(ctx, "story_overview")!;
    expect(overview).toContain(`Story headline: ${fixture.story.headline}`);
    expect(overview).toMatch(
      /^Problem: A retried payment could charge the customer twice\. \(affected: /m,
    );
    expect(overview).toMatch(/^Solution: Give every payment attempt a key/m);
    // the steps, numbered as the reader sees them (problem and solution are 1 and 2)
    expect(overview).toContain("Step 3 (C1): One key per payment attempt — ");
    expect(overview).toContain("Step 6 (C4): A timeout, then a harmless retry — ");
    // tokens are never shown raw
    expect(ctx).not.toMatch(/\{\{(ref|claim|concept):/);
  });

  it("without a step in focus, shows the main code of the story and no step", () => {
    const ctx = questionContext({ story: story(), bundle });
    expect(section(ctx, "this_step")).toBeUndefined();
    expect(unitsShown(ctx)).toEqual(["U7", "U1", "U9", "U8"]);
  });

  it("spells code refs out as path:lines, on the side they show", () => {
    const ctx = questionContext({ story: story(), bundle, stepId: "problem" });
    const step = section(ctx, "this_step")!;
    // R1 is a context window of the worker, R2 removed lines of the service (old side)
    expect(step).toContain("up to three times src/payments/worker.ts:7-14");
    expect(step).toContain("src/payments/service.ts:6-10");
  });

  it("drops a ref that resolves to nothing instead of printing the token", () => {
    const s = story();
    s.problem!.headline = "Broken {{ref:R999}} link and {{claim:P1}} claim.";
    const step = section(questionContext({ story: s, bundle, stepId: "problem" }), "this_step")!;
    expect(step.split("\n")[0]).toBe("Broken link and claim.");
  });

  it("focuses the solution with why it works", () => {
    const step = section(
      questionContext({ story: story(), bundle, stepId: "solution" }),
      "this_step",
    )!;
    expect(step.startsWith(fixture.story.solution!.headline)).toBe(true);
    expect(step).toContain("Retrying becomes safe");
  });

  it("focuses the synthesis with its written answers", () => {
    const ctx = questionContext({ story: story(), bundle, stepId: "fits" });
    const step = section(ctx, "this_step")!;
    expect(step).toContain("Checkout timeouts made the worker retry charges");
    for (const a of ["problem", "affected", "solution", "connections"] as const)
      expect(step).toContain(
        (fixture.story.synthesis!.answers[a] as string).replace(/\{\{[^}]+\}\}/g, "").slice(0, 20),
      );
    // the synthesis has no code of its own: the story's main code
    expect(unitsShown(ctx)).toEqual(["U7", "U1", "U9", "U8"]);
  });

  it("focuses the other changes with their reasons and their code", () => {
    const ctx = questionContext({ story: story(), bundle, stepId: "other" });
    expect(section(ctx, "this_step")!.split("\n")).toEqual(
      fixture.story.otherChanges.map((g) => `${g.label}: ${g.reason}`),
    );
    expect(unitsShown(ctx).sort()).toEqual(["U12", "U2", "U3", "U4", "U6"].sort());
  });

  it("focuses a step with its thesis, body, why and notes, and its own code", () => {
    const ctx = questionContext({ story: story(), bundle, stepId: "c-C1" });
    const step = section(ctx, "this_step")!;
    const c1 = fixture.story.concepts[0]!;
    expect(step.startsWith(`${c1.title}\n\n`)).toBe(true);
    expect(step).toContain(`Why this way: `);
    expect(step).toContain("Note 1 (at F7.H1.L8): same attempt → same key");
    // the concept's units, then its supporting units
    expect(unitsShown(ctx)).toEqual(["U7", "U10", "U11"]);
  });

  it("falls back to the overview for a step the story does not have", () => {
    const s = story();
    delete s.synthesis;
    delete s.problem;
    for (const stepId of ["c-C99", "fits", "problem", "nonsense"]) {
      const ctx = questionContext({ story: s, bundle, stepId });
      expect(section(ctx, "this_step"), stepId).toBeUndefined();
      expect(unitsShown(ctx), stepId).toEqual(["U7", "U1", "U9", "U8"]);
    }
    expect(section(questionContext({ story: s, bundle }), "story_overview")).not.toMatch(
      /^Problem:/m,
    );
  });

  it("includes the note being read, and only the last four questions of the thread", () => {
    const history = Array.from({ length: 6 }, (_, i) => ({ question: `q${i}`, answer: `a${i}` }));
    const ctx = questionContext({
      story: story(),
      bundle,
      stepId: "c-C3",
      note: { n: 2, text: "**Stripe** dedupes by key {{ref:R1}}" },
      history,
    });
    // refs in a note resolve against the whole story
    expect(section(ctx, "the_note_being_read")).toBe(
      "Note 2: Stripe dedupes by key src/payments/worker.ts:7-14",
    );
    expect(section(ctx, "earlier_in_this_thread")).toBe(
      "Q: q2\nA: a2\n\nQ: q3\nA: a3\n\nQ: q4\nA: a4\n\nQ: q5\nA: a5",
    );
    expect(questionContext({ story: story(), bundle, history: [] })).not.toContain(
      "<earlier_in_this_thread>",
    );
  });

  it("says so when there is no code to show", () => {
    const s = story();
    for (const c of s.concepts) c.unitIds = [];
    expect(section(questionContext({ story: s, bundle }), "code")).toBe("(none)");
  });
});

describe("answerQuestion", () => {
  const reader: RepoReader = {
    read: async (p) => (p === "src/payments/worker.ts" ? "a\nb\nc\n" : null),
    list: async () => [],
    grep: async () => [],
  };

  function ask(handler: FakeHandler, extra: { effort?: boolean; withReader?: boolean } = {}) {
    const runner = new FakeRunner(handler);
    const router = new ModelRouter(new Map([["fake", runner]]), {
      runner: "fake",
      default: "default-model",
      roles: { questions: "q-model" },
      ...(extra.effort ? { effort: { questions: "low" as const } } : {}),
    });
    const deltas: string[] = [];
    const tools: ToolCallRecord[] = [];
    const events: string[] = [];
    const result = answerQuestion({
      router,
      story: story(),
      bundle,
      question: "Why a key per attempt?",
      stepId: "c-C1",
      ...(extra.withReader === false ? {} : { reader }),
      onDelta: (d) => deltas.push(d),
      onTool: (c) => tools.push(c),
      onEvent: (e) => events.push(e.type),
    });
    return { runner, result, deltas, tools, events };
  }

  it("asks the questions model with the story context, and may read the repository", async () => {
    const { runner, result, deltas, tools, events } = ask(
      () => ({
        text: "  Because a retry must look like the same payment.\n",
        servedModel: "q-model-2026",
        toolCalls: [
          { name: "read_file", args: { path: "src/payments/worker.ts", side: "head" } },
          { name: "read_file", args: { path: "src/payments/worker.ts", side: "base" } },
          { name: "list_dir", args: { side: "head" } },
        ],
      }),
      { effort: true },
    );
    const r = await result;
    const [call] = runner.calls;
    expect(call!.system).toBe(QUESTION_SYSTEM);
    expect(call!.model).toBe("q-model");
    expect(call!.effort).toBe("low");
    expect(call!.prompt).toContain("<this_step>\nOne key per payment attempt");
    expect(call!.prompt).toContain("<question>\nWhy a key per attempt?\n</question>");
    expect(call!.prompt).toContain("You may read the repository with the tools");

    expect(r.text).toBe("Because a retry must look like the same payment.");
    expect(r).toMatchObject({ model: "q-model", servedModel: "q-model-2026", effort: "low" });
    expect(r.usage.costKind).toBe("free");
    // a file read twice is listed once; a tool without a path is not a file
    expect(r.filesRead).toEqual(["src/payments/worker.ts"]);
    expect(tools.map((t) => t.tool)).toEqual(["read_file", "read_file", "list_dir"]);
    // the answer streams; other runner events pass through
    expect(deltas.join("")).toBe("  Because a retry must look like the same payment.\n");
    expect(events).toContain("activity");
    expect(events).not.toContain("text");
    expect(events).not.toContain("tool");
  });

  it("offers no tools without a repository, and leaves out what was not reported", async () => {
    const { runner, result, tools } = ask(
      () => ({
        text: "From the story alone.",
        toolCalls: [{ name: "read_file", args: { path: "src/payments/worker.ts", side: "head" } }],
      }),
      { withReader: false },
    );
    const r = await result;
    expect(runner.calls[0]!.prompt).not.toContain("You may read the repository");
    expect(tools).toEqual([]);
    expect(r.filesRead).toEqual([]);
    expect(r.servedModel).toBeUndefined();
    expect(r.effort).toBeUndefined();
    expect(r.text).toBe("From the story alone.");
  });
});
