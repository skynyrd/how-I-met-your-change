import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";

function raw(name: string) {
  return JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  ) as { story: Record<string, unknown>; bundle: Record<string, unknown> };
}
const modelOf = (r: ReturnType<typeof raw>) =>
  new StoryModel(ChangeStory.parse(r.story), DiffBundle.parse(r.bundle));

describe("the story's chapters", () => {
  it("numbers problem, solution, every concept in teaching order, and the synthesis", () => {
    const m = modelOf(raw("retry-idempotency"));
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
    expect(m.chapters[0]!.title).toBe(m.story.headline);
    expect(m.chapters.find((c) => c.id === "c-C2")!.kicker).toBe("The data model");
    expect(m.chapters.at(-1)!.kicker).toBe("Appendix");
  });

  it("leaves out a missing synthesis, and skips unknown ids without spending a numeral", () => {
    expect(modelOf(raw("retry-idempotency-partial")).chapters.map((c) => c.id)).not.toContain(
      "fits",
    );
    const r = raw("retry-idempotency");
    r.story.teachingOrder = ["C2", "C9", "C1"];
    const m = modelOf(r);
    expect(m.chapters.map((c) => [c.id, c.numeral])).toEqual([
      ["start", ""],
      ["problem", "01"],
      ["solution", "02"],
      ["c-C2", "03"],
      ["c-C1", "04"],
      ["fits", "05"],
      ["other", ""],
    ]);
    // a concept outside the teaching order has no chapter
    expect(m.chapterOfConcept("C3")).toBeUndefined();
    expect(m.conceptLabel("C3")).toBe("C3");
  });

  it("labels a concept by its numeral and title", () => {
    const m = modelOf(raw("retry-idempotency"));
    expect(m.chapterOfConcept("C3")?.id).toBe("c-C3");
    expect(m.conceptLabel("C1")).toBe("03 · One key per payment attempt");
  });
});

describe("references", () => {
  const m = modelOf(raw("retry-idempotency"));

  it("resolve once, and an unknown one resolves to nothing", () => {
    expect(m.resolve("R404")).toBeNull();
    const r = m.resolve("R7");
    expect(r).not.toBeNull();
    expect(m.resolve("R7")).toBe(r);
  });

  it("are cited by file name and lines; the old side says 'before'", () => {
    const r3 = m.resolve("R3")!;
    expect(m.refLabel("R3")).toBe(`keys.ts:${r3.startLine}–${r3.endLine}`);
    expect(m.refLabel("R9")).toMatch(/^service\.ts:\d+–\d+ before$/);
    expect(m.refLabel("R2")).toMatch(/ before$/); // a story-level ref
    expect(m.refLabel("R404")).toBe("R404");
  });

  it("cite an unchanged file's lines without 'before', and one line without a range", () => {
    expect(m.refLabel("R1")).toBe("worker.ts:7–14");
    const p = modelOf(raw("pagination-fix"));
    const r1 = p.resolve("R1")!;
    expect(r1.startLine).toBe(r1.endLine);
    expect(p.refLabel("R1")).toBe(`${r1.path.split("/").pop()}:${r1.startLine} before`);
  });

  it("show an unchanged file's lines from the context window", () => {
    const window = (
      raw("retry-idempotency").bundle.contextWindows as {
        start: number;
        lines: string[];
      }[]
    )[0]!;
    const lines = m.linesOf(m.resolve("R1")!);
    expect(lines.map((l) => l.no)).toEqual([7, 8, 9, 10, 11, 12, 13, 14]);
    expect(lines.every((l) => l.kind === "context")).toBe(true);
    expect(lines[0]).toEqual({
      id: "X1:7",
      no: 7,
      text: window.lines[7 - window.start],
      kind: "context",
    });
  });

  it("show a changed span on its own side: old numbers without additions, new without deletions", () => {
    const before = m.linesOf(m.resolve("R9")!);
    expect(before.length).toBeGreaterThan(0);
    expect(before.some((l) => l.kind === "add")).toBe(false);
    expect(before[0]!.text).toBe("  const result = await stripe.charges.create({");
    expect(before.map((l) => l.no)).toEqual(before.map((_, i) => before[0]!.no + i));

    const after = m.linesOf(m.resolve("R8")!);
    expect(after.some((l) => l.kind === "del")).toBe(false);
    expect(after.map((l) => l.no)).toEqual(after.map((_, i) => after[0]!.no + i));
    expect(after[0]!.no).toBe(m.resolve("R8")!.startLine);
  });

  it("pair a concept's old code with its new non-test code", () => {
    const c = (id: string) => m.concepts.get(id)!;
    const c3 = m.sidePair(c("C3"));
    expect(c3.before?.ref.id).toBe("R9");
    expect(c3.after?.ref.id).toBe("R7");
    // only new code: no before
    expect(Object.keys(m.sidePair(c("C1")))).toEqual(["after"]);
    // only tests: neither side
    expect(m.sidePair(c("C4"))).toEqual({});
  });
});

describe("files and units", () => {
  const m = modelOf(raw("retry-idempotency"));

  it("a file takes the most significant tier of its units", () => {
    expect(m.fileRole("F9")).toEqual({ tier: "meaningful", conceptIds: ["C3"], groupIds: [] });
    expect(m.fileRole("F10")).toEqual({ tier: "supporting", conceptIds: ["C1"], groupIds: [] });
    expect(m.fileRole("F3")).toEqual({ tier: "other", conceptIds: [], groupIds: ["G1"] });
    expect(m.fileRole("F404")).toEqual({ tier: "other", conceptIds: [], groupIds: [] });
  });

  it("finds the unit that owns a line, and a file's language by path", () => {
    const unit = (m.bundle.inventory.units as { id: string; lineIds: string[] }[]).find(
      (u) => u.id === "U9",
    )!;
    expect(m.unitOfLine(unit.lineIds[0]!)).toBe("U9");
    expect(m.unitOfLine("F99.H1.L1")).toBeUndefined();
    expect(m.unitTier("U3")).toEqual({ tier: "other", groupId: "G1" });
    expect(m.unitTier("U404")).toBeUndefined();
    expect(m.languageOf("docs/payments.md")).toBe("markdown");
    expect(m.languageOf("nowhere.rs")).toBe("text");
  });

  it("counts the story's files apart from the other changes", () => {
    expect(m.stats).toEqual({
      files: 11,
      additions: 69,
      deletions: 9,
      storyFiles: 6,
      otherFiles: 5,
      // the five other-change groups: 2 + 4 + 1 + 3 + 6 lines
      otherLines: 16,
    });
    const p = modelOf(raw("pagination-fix")).stats;
    expect(p).toMatchObject({ files: 2, storyFiles: 2, otherFiles: 0, otherLines: 0 });
  });
});
