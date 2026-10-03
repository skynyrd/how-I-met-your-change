import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import { type Frame, planChapter } from "../src/story/frames";

function load(name: string) {
  const raw = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  );
  return new StoryModel(ChangeStory.parse(raw.story), DiffBundle.parse(raw.bundle));
}
const plan = (m: StoryModel, id: string) => planChapter(m, m.chapters.find((c) => c.id === id)!);
const frameOf = (p: ReturnType<typeof plan>, block: number): Frame =>
  p.frames[p.blockFrame[block]!]!;

describe("story model", () => {
  const m = load("retry-idempotency");
  it("orders chapters: title, problem, solution, concepts in teaching order, synthesis, appendix", () => {
    expect(m.chapters.map((c) => [c.id, c.numeral])).toEqual([
      ["start", ""],
      ["problem", "01"],
      ["solution", "02"],
      ["c-C1", "03"],
      ["c-C2", "04"],
      ["c-C3", "05"],
      ["c-C4", "06"],
      ["fits", "07"],
      ["other", ""],
    ]);
  });
  it("labels references like citations, marking old-side code", () => {
    expect(m.refLabel("R3")).toBe("keys.ts:7–9");
    expect(m.refLabel("R2")).toBe("service.ts:6–10 before");
    expect(m.refLabel("R1")).toBe("worker.ts:7–14");
  });
  it("knows which files tell the story", () => {
    expect(m.stats).toMatchObject({ files: 11, storyFiles: 6, otherFiles: 5 });
    const svc = m.bundle.inventory.files.find((f) => f.path.endsWith("payments/service.ts"))!;
    expect(m.fileRole(svc.id)).toMatchObject({ tier: "meaningful", conceptIds: ["C3"] });
  });
  it("reads context-file lines from the bundle windows", () => {
    const lines = m.linesOf(m.resolve("R1")!);
    expect(lines[0]).toMatchObject({
      no: 7,
      text: expect.stringContaining("for (let attempt = 1"),
    });
  });
});

describe("frame planning (what the stage shows per step)", () => {
  const m = load("retry-idempotency");

  it("problem: follows the prose — code, then the diagram, then code", () => {
    const p = plan(m, "problem");
    expect(frameOf(p, 0)).toMatchObject({ kind: "code", refs: ["R1"] });
    expect(frameOf(p, 1)).toMatchObject({ kind: "diagram" });
    expect(frameOf(p, 2)).toMatchObject({ kind: "code", refs: ["R2"] });
  });

  it("solution: before first, then after", () => {
    const p = plan(m, "solution");
    expect(frameOf(p, 0)).toMatchObject({ kind: "morph", show: "before" });
    expect(frameOf(p, 1)).toMatchObject({ kind: "morph", show: "after" });
  });

  it("ref-tour walks the tour order", () => {
    const p = plan(m, "c-C2");
    expect(frameOf(p, 0)).toMatchObject({ kind: "code", refs: ["R5"] });
    expect(frameOf(p, 1)).toMatchObject({ kind: "code", refs: ["R6"] });
  });

  it("code-stage keeps one wide frame with every primary ref and the annotations", () => {
    const p = plan(m, "c-C3");
    expect(p.wide).toBe(true);
    expect(p.frames).toHaveLength(1);
    expect(p.frames[0]).toMatchObject({ kind: "code", refs: ["R7", "R8"], wide: true });
    expect((p.frames[0] as { annotations: unknown[] }).annotations).toHaveLength(2);
  });

  it("before-after-code pairs old and new, and still shows explicitly cited refs", () => {
    const pm = load("pagination-fix");
    const p = plan(pm, "c-C1");
    expect(frameOf(p, 0)).toMatchObject({ kind: "pair", before: "R1", after: "R2" });
    expect(frameOf(p, 1)).toMatchObject({ kind: "code", refs: ["R3"] });
  });

  it("synthesis shows the flow", () => {
    expect(plan(m, "fits").frames[0]).toMatchObject({ kind: "diagram" });
  });

  it("every block maps to a frame", () => {
    for (const c of m.chapters.filter((x) => x.kind !== "title" && x.kind !== "other")) {
      const p = plan(m, c.id);
      expect(p.blockFrame).toHaveLength(p.blocks.length);
      for (const i of p.blockFrame) expect(p.frames[i]).toBeDefined();
    }
  });
});
