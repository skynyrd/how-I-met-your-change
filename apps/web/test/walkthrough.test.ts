import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle, type DiffLine } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import { buildSteps, splitRows } from "../src/story/walkthrough";

function load(name: string) {
  const raw = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  );
  return new StoryModel(ChangeStory.parse(raw.story), DiffBundle.parse(raw.bundle));
}

const line = (id: string, kind: DiffLine["kind"], text = id): DiffLine => ({ id, kind, text });

describe("splitRows", () => {
  it("pairs deletions with the additions that replace them, context on both sides", () => {
    const rows = splitRows([
      line("L1", "context"),
      line("L2", "del"),
      line("L3", "del"),
      line("L4", "add"),
      line("L5", "context"),
      line("L6", "add"),
    ]);
    expect(rows.map((r) => [r.left?.id, r.right?.id])).toEqual([
      ["L1", "L1"],
      ["L2", "L4"],
      ["L3", undefined],
      ["L5", "L5"],
      [undefined, "L6"],
    ]);
  });
});

describe("buildSteps", () => {
  const m = load("retry-idempotency");
  const steps = buildSteps(m);

  it("has one step per chapter, ending with the other changes", () => {
    expect(steps.map((s) => s.id)).toEqual([
      "problem",
      "solution",
      "c-C1",
      "c-C2",
      "c-C3",
      "c-C4",
      "fits",
      "other",
    ]);
  });

  it("anchors every note on a line that is on screen", () => {
    for (const s of steps)
      for (const n of s.notes)
        expect(
          s.blocks.some((b) =>
            b.rows.some((r) => r.left?.id === n.lineId || r.right?.id === n.lineId),
          ),
          `${s.id} note ${n.n}`,
        ).toBe(true);
  });

  it("uses the model's walkthrough when there is one, in its order", () => {
    const c3 = steps.find((s) => s.id === "c-C3")!;
    const annotations = c3.concept!.presentation.annotations!;
    expect(c3.notes.map((n) => n.text)).toEqual(annotations.map((a) => a.text));
    expect(c3.notes.every((n) => n.source === "annotation")).toBe(true);
    // the prose stays beside the code
    expect(c3.prose.length).toBeGreaterThan(0);
  });

  it("turns prose that cites code into notes when there is no walkthrough", () => {
    const c1 = buildSteps(load("pagination-fix")).find((s) => s.id === "c-C1")!;
    expect(c1.notes[0]).toMatchObject({ n: 1, source: "prose", side: "old" });
    // the block holding note 1 comes first
    expect(c1.blocks[0]!.path).toBe("src/api/pagination.ts");
  });
});
