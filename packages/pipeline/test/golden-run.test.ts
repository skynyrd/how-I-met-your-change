// Golden run (Epic 07): a fixture change + recorded model answers → the
// identical ChangeStory, every time. A regression guard for assembly:
// renumbering, other-change groups, coverage, diagrams, provenance, bundle.
//
// The answers are in golden/catalog.cassette.json (hand-recorded against the
// change in golden/catalog-change.ts). What depends on the clock or on prompt
// wording (timestamps, durations, token counts, the prompt version) is
// replaced before the comparison. After an intended change to assembly,
// review the snapshot diff and update it with `vitest run -u`.
import type { FakeCall } from "@himyc/models";
import { ChangeStory, validateStory } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AnalyzeResult, PIPELINE_VERSION, type StageCache } from "../src";
import {
  type CatalogChange,
  catalogChange,
  loadCassette,
  replay,
  runStory,
} from "./golden/catalog-change";

let change: CatalogChange;
beforeAll(async () => {
  change = await catalogChange();
});
afterAll(() => change.dispose());

/** The run without what legitimately differs between runs. */
function normalize(r: AnalyzeResult) {
  const story = structuredClone(r.story);
  expect(story.provenance.pipelineVersion).toBe(PIPELINE_VERSION);
  expect(Number.isNaN(Date.parse(story.provenance.generatedAt))).toBe(false);
  story.provenance.pipelineVersion = "<pipeline version>";
  story.provenance.generatedAt = "<generated at>";
  for (const s of story.provenance.stages) {
    s.durationMs = 0;
    // the fake runner counts prompt characters: prompt wording is not under test here
    delete s.inputTokens;
    delete s.outputTokens;
  }
  const { inventory: _inventory, ...bundle } = r.bundle;
  return { story, bundle };
}

const callSummary = (calls: FakeCall[]) =>
  calls.map((c) => `${c.schemaName} ${c.model}${c.effort ? ` ${c.effort}` : ""}`).sort();

describe("golden run: catalog change + recorded answers", () => {
  it("assembles the recorded story", async () => {
    const handler = replay(loadCassette());
    const { runner, result } = runStory(change.input, handler);
    const r = await result;

    expect(() => ChangeStory.parse(r.story)).not.toThrow();
    expect(validateStory(r.story, change.input.inventory)).toEqual([]);
    expect(r.story.status).toBe("complete");
    // every recorded answer was used exactly once, and nothing needed a repair
    expect([...handler.used].sort()).toEqual(Object.keys(loadCassette()).sort());
    expect(r.story.provenance.stages.some((s) => s.repaired)).toBe(false);
    // no temporary path reaches the story
    expect(JSON.stringify(r)).not.toContain("himyc-fixture-");

    const golden = { ...normalize(r), calls: callSummary(runner.calls) };
    await expect(`${JSON.stringify(golden, null, 2)}\n`).toMatchFileSnapshot(
      "golden/catalog.story.snap",
    );
  });

  it("is identical on a second run", async () => {
    const a = await runStory(change.input, replay(loadCassette())).result;
    const b = await runStory(change.input, replay(loadCassette())).result;
    expect(normalize(b)).toEqual(normalize(a));
  });

  it("gives the same story from the stage cache, without calling a model", async () => {
    const store = new Map<string, unknown>();
    const cache: StageCache = {
      get: async (k) => store.get(k),
      set: async (k, v) => {
        store.set(k, v);
      },
    };
    const first = await runStory(change.input, replay(loadCassette()), { cache }).result;
    const { runner, result } = runStory(
      change.input,
      () => {
        throw new Error("a cached run must not call the model");
      },
      { cache },
    );
    const second = await result;
    expect(runner.calls).toEqual([]);
    expect(second.story.provenance.stages.every((s) => s.cached)).toBe(true);
    const strip = (r: AnalyzeResult) => {
      const n = normalize(r);
      n.story.provenance.stages = [];
      // see the expected failure below
      delete (n.story.investigation as { toolCalls?: number }).toolCalls;
      delete (n.story.investigation as { bytesRead?: number }).bytesRead;
      return n;
    };
    expect(strip(second)).toEqual(strip(first));
  });

  it.fails("keeps the investigation's tool calls and bytes read in a cached story", async () => {
    // BUG (pipeline.ts ~1247: toolCalls comes from the stage record, bytesRead
    // from this run's tool trace): a cached investigation restores the files it
    // read (contextFiles) but reports 0 tool calls and 0 bytes read.
    const store = new Map<string, unknown>();
    const cache: StageCache = {
      get: async (k) => store.get(k),
      set: async (k, v) => {
        store.set(k, v);
      },
    };
    const first = await runStory(change.input, replay(loadCassette()), { cache }).result;
    const second = await runStory(change.input, replay(loadCassette()), { cache }).result;
    expect(second.story.contextFiles).toEqual(first.story.contextFiles);
    expect(second.story.investigation).toEqual(first.story.investigation);
  });
});
