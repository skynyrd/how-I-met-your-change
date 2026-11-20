// Stage validators (Epic 07 "semantic validation"), one stage at a time, with
// fixture IRs: the recorded answers of the golden run are valid; each test
// breaks one stage's answer and checks
//   - the problems the model is told in its single repair round, and
//   - what the story does when the repaired answer is still invalid.
// The checks themselves are unit-tested in checks.test.ts; this covers the
// stage-specific rules wired around them (structure, step, synthesis, notes,
// shorten) and how each stage degrades.
import type { FakeCall, FakeReply, FakeRunner } from "@himyc/models";
import { EngineError, LIMITS, validateStory } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NarrativeCall, PresentCall, StructureCall, SynthesisCall } from "../src";
import {
  type Cassette,
  type CatalogChange,
  callKey,
  catalogChange,
  loadCassette,
  replay,
  runStory,
} from "./golden/catalog-change";

const cassette: Cassette = loadCassette();
let change: CatalogChange;
beforeAll(async () => {
  change = await catalogChange();
});
afterAll(() => change.dispose());

/** A recorded answer, changed. */
function edit<T>(key: string, f: (v: T) => void): FakeReply {
  const r = structuredClone(cassette[key]!);
  f(r.value as T);
  return r;
}

/** Run with `key` answered by `bad` on the first attempt (or on every attempt). */
function runWith(key: string, bad: FakeReply, opts: { always?: boolean } = {}) {
  return runStory(
    change.input,
    replay(cassette, (k, attempt) =>
      k === key && (opts.always || attempt === 0) ? bad : undefined,
    ),
  );
}

/** The problems listed in the repair round of the calls with this key. */
function repairProblems(runner: FakeRunner, key: string): string[] {
  const calls = runner.calls.filter((c: FakeCall) => callKey(c) === key);
  expect(calls.length, `calls of ${key}`).toBeGreaterThanOrEqual(2);
  const p = calls[1]!.prompt;
  const at = p.lastIndexOf(`Your ${calls[1]!.schemaName} output has these problems:`);
  expect(at, "a repair round").toBeGreaterThan(-1);
  return p
    .slice(at)
    .split("\n")
    .slice(1)
    .filter((l) => l.startsWith("- "))
    .map((l) => l.slice(2));
}

const stage = (
  r: { story: { provenance: { stages: { name: string; repaired?: boolean }[] } } },
  name: string,
) => r.story.provenance.stages.find((s) => s.name === name);

describe("triage", () => {
  it("asks again when a quote of the brief is not in its source", async () => {
    const bad = edit<{ brief: { quotes: { quote: string }[] } }>("triage", (v) => {
      v.brief.quotes[0]!.quote = "Pages were lost every day.";
    });
    const { runner, result } = runWith("triage", bad);
    const r = await result;
    expect(repairProblems(runner, "triage")).toEqual([
      'brief.quotes: quote "Pages were lost every day." is not verbatim in the commit-message',
    ]);
    expect(stage(r, "triage:1")?.repaired).toBe(true);
    expect(r.story.status).toBe("complete");
  });
});

describe("investigate", () => {
  const bad = edit<{ findings: { refs: { from: string; to: string }[] }[] }>("investigate", (v) => {
    v.findings[0]!.refs[0]!.to = "30";
  });

  it("asks again for a context ref outside what was read", async () => {
    const { runner, result } = runWith("investigate", bad);
    await result;
    expect(repairProblems(runner, "investigate")).toEqual([
      "findings[0]: R1: lines 3-30 were not retrieved for src/api/list.ts",
    ]);
  });

  it("drops the investigation, not the story, when the repair fails too", async () => {
    const { result } = runWith("investigate", bad, { always: true });
    const r = await result;
    expect(r.story.warnings.map((w) => w.code)).toEqual(["INVESTIGATION_FAILED"]);
    expect(r.story.status).toBe("complete");
    expect(r.story.investigation?.findings ?? []).toEqual([]);
    expect(validateStory(r.story, change.input.inventory)).toEqual([]);
  });
});

describe("structure", () => {
  it("lists every broken rule of the concepts and the order", async () => {
    const bad = edit<StructureCall>("structure", (v) => {
      const [c1, c2] = v.concepts as [StructureCall["concepts"][0], StructureCall["concepts"][0]];
      c1.unitIds = ["U3", "U4"]; // U4 was sorted as "other"
      c1.relations = [{ kind: "tested-by", target: "C7", note: "" }];
      c2.unitIds = ["U3"]; // U3 twice; U2 nowhere
      c2.supportingUnitIds = ["U1"]; // the lockfile cannot be attached
      v.order.teachingOrder = ["C2", "C1"]; // C2 requires C1
      v.order.bridges = v.order.bridges.filter((b) => b.conceptId === "C1");
    });
    const { runner, result } = runWith("structure", bad);
    const r = await result;
    expect(repairProblems(runner, "structure")).toEqual([
      "C1.unitIds: U4 is not a meaningful unit (attach it as supporting instead)",
      "C1 relates to unknown concept C7",
      "U3 is the subject of both C1 and C2",
      "C2.supportingUnitIds: U1 cannot be attached",
      "meaningful units not in any concept: U2",
      "C2 requires C1, so C1 must come first in teachingOrder",
      "order.bridges is missing C2",
    ]);
    expect(r.story.status).toBe("complete");
    expect(stage(r, "structure")?.repaired).toBe(true);
  });

  it("wants C-numbered ids, each in the teaching order once", async () => {
    const bad = edit<StructureCall>("structure", (v) => {
      v.concepts[1]!.id = "tests";
      v.concepts[1]!.relations = [];
      v.order.teachingOrder = ["C1", "C1"];
    });
    const { runner, result } = runWith("structure", bad);
    await result;
    expect(repairProblems(runner, "structure")).toEqual([
      "C1 relates to unknown concept C2", // it was renamed
      'concept id "tests" must look like C1, C2…',
      "order.teachingOrder must list every concept id exactly once",
      "order.bridges is missing tests",
    ]);
  });

  it("fails the run when the repaired structure is still invalid", async () => {
    const bad = edit<StructureCall>("structure", (v) => {
      v.order.teachingOrder = [];
    });
    const { result } = runWith("structure", bad, { always: true });
    const e = await result.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(EngineError);
    expect((e as EngineError).code).toBe("MODEL_OUTPUT_INVALID");
    expect((e as EngineError).message).toContain("structure");
  });
});

describe("narrative", () => {
  const bad = edit<NarrativeCall>("narrative", (v) => {
    v.headline = "h".repeat(LIMITS.headline + 5); // advisory: rides along with the hard problems
    v.problem.claims[0]!.evidence.sources = [];
    v.problem.body[0]!.text = "Before {{ref:R1}}, {{claim:P9}}.";
    v.problem.body.push({ type: "excerpt", text: "", refs: ["R5"], tone: "none", diagram: null });
    v.solution.claims[0]!.evidence.reasoning = "";
    v.solution.whyItWorks = "See {{concept:C8}}.";
    const nodes = v.solution.after!.nodes;
    for (let i = 0; i < 9; i++) nodes.push({ ...nodes[0]!, id: `extra${i}` });
  });

  it("lists the problems of both chapters, and the advice with them", async () => {
    const { runner, result } = runWith("narrative", bad);
    const r = await result;
    expect(repairProblems(runner, "narrative")).toEqual([
      'problem.claims: claim P1 is "observed" but has no source; add one or downgrade it',
      "problem.body[2]: excerpt uses R5, which is not one of your refs",
      "problem: {{claim:P9}} is used but no claim with id P9 is defined",
      'solution.claims: claim P1 is "inferred" and needs reasoning',
      "solution: {{concept:C8}} is used but no concept with id C8 is defined",
      "solution.after: a diagram needs 2–10 nodes (has 12)",
      `headline is ${LIMITS.headline + 5} characters; keep it under 110`,
    ]);
    expect(r.story.status).toBe("complete");
    expect(stage(r, "narrative")?.repaired).toBe(true);
  });

  it("leaves out the problem and solution, not the steps, when the repair fails too", async () => {
    const { result } = runWith("narrative", bad, { always: true });
    const r = await result;
    expect(r.story.warnings.map((w) => w.code)).toEqual(["NARRATIVE_FAILED"]);
    expect(r.story.status).toBe("partial");
    expect(r.story.problem).toBeUndefined();
    expect(r.story.solution).toBeUndefined();
    expect(r.story.headline).toBe(change.input.meta.title);
    expect(r.story.concepts.map((c) => c.id)).toEqual(["C1", "C2"]);
    expect(validateStory(r.story, change.input.inventory)).toEqual([]);
  });
});

describe("present (one step)", () => {
  const bad = edit<PresentCall>("present:C2", (v) => {
    v.conceptId = "C1";
    v.refs = [];
    v.why = "Because {{claim:P4}}.";
  });

  it("asks for the right concept, own refs and known tokens", async () => {
    const { runner, result } = runWith("present:C2", bad);
    await result;
    expect(repairProblems(runner, "present:C2")).toEqual([
      "conceptId must be C2",
      "body[1]: excerpt uses R1, which is not one of your refs",
      "text: {{ref:R1}} is used but no ref with id R1 is defined",
      "text: {{claim:P4}} is used but no claim with id P4 is defined",
      "define at least one code ref (layout needs code)",
    ]);
  });

  it("accepts a diagram-only step without code refs", async () => {
    const ok = edit<PresentCall>("present:C2", (v) => {
      v.layout = "diagram-only";
      v.refs = [];
      v.body = [{ type: "prose", text: "Two tests.", refs: [], tone: "none", diagram: null }];
    });
    const { runner, result } = runWith("present:C2", ok);
    const r = await result;
    expect(runner.calls.filter((c) => callKey(c) === "present:C2")).toHaveLength(1);
    expect(r.story.concepts[1]!.presentation.layout).toBe("diagram-only");
  });

  it("degrades only that step when the repair fails too", async () => {
    const { result } = runWith("present:C2", bad, { always: true });
    const r = await result;
    expect(r.story.status).toBe("partial");
    expect(r.story.warnings).toEqual([
      {
        code: "CONCEPT_FAILED",
        message:
          'Step "Tests that hold the rule" could not be written in full; showing its code with a short summary.',
      },
    ]);
    const [c1, c2] = r.story.concepts;
    expect(c1!.presentation.annotations?.length).toBe(2);
    // the degraded step still shows its code, under its thesis
    expect(c2!.body.map((b) => b.type)).toContain("excerpt");
    expect(c2!.unitIds).toEqual(["U2"]);
    expect(validateStory(r.story, change.input.inventory)).toEqual([]);
  });
});

describe("notes follow-up", () => {
  it("asks for notes on changed code lines only, then adds them to the step", async () => {
    // the step's walkthrough skips its only hunk, so a notes call follows
    const noNotes = edit<PresentCall>("present:C1", (v) => {
      v.annotations = [];
    });
    const { runner, result } = runStory(
      change.input,
      replay(cassette, (k, attempt) => {
        if (k === "present:C1") return noNotes;
        if (k !== "notes") return undefined;
        return attempt === 0
          ? {
              value: {
                annotations: [
                  { at: "F3.H1.L1", text: "A doc comment." },
                  { at: "F3.H1.L4", text: " " },
                ],
              },
            }
          : {
              value: { annotations: [{ at: "F3.H1.L4", text: "Refuses a page size below one." }] },
            };
      }),
    );
    const r = await result;
    expect(repairProblems(runner, "notes")).toEqual([
      "note 1 is at F3.H1.L1, which is not a changed line of code (comments don't count) of a block under <blocks_without_notes>",
      "note 2 is empty",
    ]);
    expect(r.story.concepts[0]!.presentation.annotations).toEqual([
      { at: "F3.H1.L4", text: "Refuses a page size below one." },
    ]);
    expect(r.story.status).toBe("complete");
  });
});

describe("shorten follow-up", () => {
  it("wants every key known, short enough, with its tokens kept", async () => {
    const longHeadline = `${"A very long headline about page counts ".repeat(4).trim()}.`;
    const longThesis = `${"The count now rounds up for every partly full page ".repeat(5).trim()} ({{concept:C2}}).`;
    const answers: FakeReply[] = [];
    const { runner, result } = runStory(
      change.input,
      replay(cassette, (k, attempt) => {
        if (k === "narrative")
          return edit<NarrativeCall>("narrative", (v) => {
            v.headline = longHeadline;
          });
        if (k === "structure")
          return edit<StructureCall>("structure", (v) => {
            v.concepts[0]!.thesis = longThesis;
          });
        if (k !== "shorten") return undefined;
        const reply =
          attempt === 0
            ? {
                value: {
                  texts: [
                    { key: "T3", text: "x" },
                    { key: "T1", text: longHeadline },
                    { key: "T2", text: "The count rounds up." },
                  ],
                },
              }
            : {
                value: {
                  texts: [
                    { key: "T1", text: "Page counts round up." },
                    { key: "T2", text: "The count rounds up ({{concept:C2}})." },
                  ],
                },
              };
        answers.push(reply);
        return reply;
      }),
    );
    const r = await result;
    expect(repairProblems(runner, "shorten")).toEqual([
      "unknown key T3",
      `T1 is ${longHeadline.length} characters; keep it under 110`,
      "T2 must keep its {{…}} tokens exactly",
    ]);
    expect(r.story.headline).toBe("Page counts round up.");
    expect(r.story.concepts[0]!.thesis).toBe("The count rounds up ({{concept:C2}}).");
    // only the follow-up was asked again, not the stages
    expect(runner.calls.filter((c) => callKey(c) === "narrative")).toHaveLength(1);
    expect(answers).toHaveLength(2);
  });
});

describe("synthesis", () => {
  const bad = edit<SynthesisCall>("synthesis", (v) => {
    v.answers.keyPieces = [{ conceptId: "C9", oneLiner: "?" }, v.answers.keyPieces[0]!];
    v.flow.nodes[2]!.conceptId = "C5";
    v.summary = "It fits ({{concept:C3}}).";
  });

  it("asks for known concepts in the flow, the key pieces and the summary", async () => {
    const { runner, result } = runWith("synthesis", bad);
    await result;
    expect(repairProblems(runner, "synthesis")).toEqual([
      "flow: node count links unknown concept C5",
      "keyPieces: unknown concept C9",
      "keyPieces is missing C2",
      "summary: {{concept:C3}} is used but no concept with id C3 is defined",
    ]);
  });

  it("leaves out the synthesis when the repair fails too", async () => {
    const { result } = runWith("synthesis", bad, { always: true });
    const r = await result;
    expect(r.story.status).toBe("partial");
    expect(r.story.warnings.map((w) => w.code)).toEqual(["SYNTHESIS_FAILED"]);
    expect(r.story.synthesis).toBeUndefined();
    expect(validateStory(r.story, change.input.inventory)).toEqual([]);
  });
});
