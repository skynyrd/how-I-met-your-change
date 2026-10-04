import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle, type DiffLine } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import {
  buildSteps,
  type DiffBlock,
  displayOrder,
  FALLBACK_MAX,
  fallbackNote,
  type Line,
  short,
  splitRows,
  summaryNotes,
} from "../src/story/walkthrough";

// biome-ignore lint/suspicious/noExplicitAny: fixture JSON, adjusted per test
function load(name: string, adjust: (raw: any) => void = () => {}) {
  const raw = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  );
  adjust(raw);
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

describe("displayOrder", () => {
  it("reads a shared row left to right: the removed line before the one replacing it", () => {
    const rows = splitRows([
      line("F1.H1.L1", "context"),
      line("F1.H1.L2", "del"),
      line("F1.H1.L3", "add"),
    ]);
    const b = { key: "F1.H1", rows } as unknown as DiffBlock;
    const at = displayOrder([b]);
    const pos = (id: string) => at.get(id)!.pos;
    expect(pos("F1.H1.L1")).toBeLessThan(pos("F1.H1.L2"));
    expect(pos("F1.H1.L2")).toBeLessThan(pos("F1.H1.L3"));
  });
});

describe("buildSteps", () => {
  const m: StoryModel = load("retry-idempotency");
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

  it("gives every changed block at least one note", () => {
    for (const name of ["retry-idempotency", "pagination-fix", "retry-idempotency-partial"])
      for (const s of buildSteps(load(name)))
        for (const b of s.blocks.filter((x) => !x.context))
          expect(
            s.notes.some((n) => n.blockKey === b.key),
            `${name} ${s.id} ${b.key}`,
          ).toBe(true);
  });

  it("numbers notes in reading order: top to bottom through the blocks as shown", () => {
    for (const name of ["retry-idempotency", "pagination-fix"])
      for (const s of buildSteps(load(name))) {
        const at = displayOrder(s.blocks);
        const pos = s.notes.map((n) => at.get(n.lineId)!.pos);
        expect(pos, `${name} ${s.id}`).toEqual([...pos].sort((a, b) => a - b));
        expect(s.notes.map((n) => n.n)).toEqual(s.notes.map((_, i) => i + 1));
      }
  });

  it("labels a step with a long title at a word boundary, in at most 40 characters", () => {
    const long = "Charging at most once, even when Stripe times out and the worker retries";
    const c3 = buildSteps(
      load("retry-idempotency", (raw) => {
        raw.story.concepts.find((c: { id: string }) => c.id === "C3").title = long;
      }),
    ).find((s) => s.id === "c-C3")!;
    expect(c3.title).toBe(long);
    expect(c3.label).toBe("Charging at most once, even when Stripe…");
    expect(c3.label.length).toBeLessThanOrEqual(40);
    // short titles stay whole
    expect(steps.find((s) => s.id === "c-C1")!.label).toBe("One key per payment attempt");
  });

  it("explains a block whose change has no summary with the plain facts", () => {
    // C3 also shows the database client's change, which nothing explains
    const c3 = buildSteps(
      load("retry-idempotency", (raw) => {
        raw.story.concepts.find((c: { id: string }) => c.id === "C3").unitIds.push("U5");
        delete raw.story.classification.U5;
      }),
    ).find((s) => s.id === "c-C3")!;
    const db = c3.blocks.find((b) => b.path === "src/db/client.ts")!;
    const note = c3.notes.find((n) => n.blockKey === db.key)!;
    expect(note.source).toBe("summary");
    expect(note.text).toMatch(/^Not summarised: \+\d+( −\d+)? lines? in `client\.ts`\.$/);
  });

  it("explains an unannotated block with its change's summary", () => {
    const c2 = steps.find((s) => s.id === "c-C2")!;
    const summaries = c2.notes.filter((n) => n.source === "summary");
    for (const n of summaries) {
      const unit = m.bundle.inventory.units.find((u) => u.hunkIds.includes(n.blockKey))!;
      expect(n.text).toBe(m.story.classification[unit.id]!.summary);
    }
  });
});

describe("summaryNotes", () => {
  const block = (key: string, kinds: string, context = false): DiffBlock => {
    const lines: Line[] = [...kinds].map((k, i) => ({
      id: `${key}.L${i + 1}`,
      text: `line ${i + 1}`,
      kind: k === "a" ? "add" : k === "d" ? "del" : "context",
    }));
    return {
      key,
      fileId: key.split(".")[0]!,
      path: `${key}.kt`,
      language: "kotlin",
      header: "@@",
      context,
      rows: [],
      lines,
      emphasis: new Set(),
    };
  };
  const model = (units: { id: string; hunk: string; lines: string[] }[]) =>
    ({
      bundle: {
        inventory: {
          units: units.map((u) => ({ id: u.id, hunkIds: [u.hunk], lineIds: u.lines })),
        },
      },
      story: {
        classification: Object.fromEntries(
          units.map((u) => [u.id, { summary: `What ${u.id} does` }]),
        ),
      },
    }) as unknown as StoryModel;

  it("anchors on the first added line (after side)", () => {
    const b = block("F1.H1", "cddac");
    const notes = summaryNotes(
      model([{ id: "U1", hunk: "F1.H1", lines: ["F1.H1.L2", "F1.H1.L3", "F1.H1.L4"] }]),
      [b],
      [],
    );
    expect(notes).toEqual([
      {
        lineId: "F1.H1.L4",
        side: "new",
        text: "What U1 does",
        source: "summary",
        blockKey: "F1.H1",
      },
    ]);
  });

  it("anchors on the first non-blank changed line, not on a blank one", () => {
    const b = block("F6.H1", "caaa");
    b.lines[1]!.text = "";
    b.lines[2]!.text = "   ";
    const notes = summaryNotes(
      model([{ id: "U8", hunk: "F6.H1", lines: ["F6.H1.L2", "F6.H1.L3", "F6.H1.L4"] }]),
      [b],
      [],
    );
    expect(notes[0]).toMatchObject({ lineId: "F6.H1.L4", side: "new" });
    // only blank lines added: the first non-blank line removed
    const c = block("F7.H1", "dda");
    c.lines[0]!.text = "";
    c.lines[2]!.text = "";
    const [only] = summaryNotes(model([{ id: "U9", hunk: "F7.H1", lines: [] }]), [c], []);
    expect(only).toMatchObject({ lineId: "F7.H1.L2", side: "old" });
  });

  it("anchors a deletion-only block on its first deleted line (before side)", () => {
    const notes = summaryNotes(
      model([{ id: "U2", hunk: "F2.H1", lines: ["F2.H1.L2", "F2.H1.L3"] }]),
      [block("F2.H1", "cddc")],
      [],
    );
    expect(notes[0]).toMatchObject({ lineId: "F2.H1.L2", side: "old" });
  });

  it("leaves blocks that already have a note, and unchanged context, alone", () => {
    const m2 = model([{ id: "U3", hunk: "F3.H1", lines: ["F3.H1.L1"] }]);
    const b = block("F3.H1", "a");
    const existing = [
      {
        lineId: "F3.H1.L1",
        side: "new" as const,
        text: "x",
        source: "annotation" as const,
        blockKey: "F3.H1",
      },
    ];
    expect(summaryNotes(m2, [b], existing)).toEqual([]);
    expect(summaryNotes(m2, [block("F3.H1", "a", true)], [])).toEqual([]);
  });

  it("gives each unit of a block its own summary, once", () => {
    const notes = summaryNotes(
      model([
        { id: "U4", hunk: "F4.H1", lines: ["F4.H1.L1"] },
        { id: "U5", hunk: "F4.H1", lines: ["F4.H1.L3"] },
      ]),
      [block("F4.H1", "aca")],
      [],
    );
    expect(notes.map((n) => [n.lineId, n.text])).toEqual([
      ["F4.H1.L1", "What U4 does"],
      ["F4.H1.L3", "What U5 does"],
    ]);
  });

  it("states the facts for a block whose change has no summary", () => {
    const b = block("F8.H1", "cadaa");
    b.path = "services/restaurant-service/src/main/kotlin/LunchMenuService.kt";
    const m3 = {
      bundle: { inventory: { units: [{ id: "U10", hunkIds: ["F8.H1"], lineIds: [] }] } },
      story: { classification: {} },
    } as unknown as StoryModel;
    expect(summaryNotes(m3, [b], [])).toEqual([
      {
        lineId: "F8.H1.L2",
        side: "new",
        text: "Not summarised: +3 −1 lines in `LunchMenuService.kt`.",
        source: "summary",
        blockKey: "F8.H1",
      },
    ]);
    // a block covered by no change unit at all gets the same
    const lone = { ...m3, bundle: { inventory: { units: [] } } } as unknown as StoryModel;
    expect(summaryNotes(lone, [b], [])[0]!.text).toMatch(/^Not summarised/);
  });

  it("keeps the fallback within 120 characters, whatever the file is called", () => {
    const b = block("F9.H1", "a");
    expect(fallbackNote(b)).toBe("Not summarised: +1 line in `F9.H1.kt`.");
    b.path = `src/${"VeryLongGeneratedName".repeat(10)}.kt`;
    const text = fallbackNote(b);
    expect(text.length).toBeLessThanOrEqual(FALLBACK_MAX);
    expect(text).toMatch(/^Not summarised: \+1 line in `VeryLong.*…`\.$/);
    const del = block("F9.H2", "dd");
    expect(fallbackNote(del)).toBe("Not summarised: −2 lines in `F9.H2.kt`.");
  });

  it("never puts two notes on one line: changes anchored on the same line share it", () => {
    const notes = summaryNotes(
      model([
        { id: "U6", hunk: "F5.H1", lines: [] },
        { id: "U7", hunk: "F5.H1", lines: [] },
      ]),
      [block("F5.H1", "da")],
      [],
    );
    expect(notes.map((n) => [n.lineId, n.text])).toEqual([
      ["F5.H1.L2", "What U6 does\n\nWhat U7 does"],
    ]);
  });
});

describe("short", () => {
  it("cuts at a word boundary, at most 40 characters, the ellipsis included", () => {
    expect(short("Remembering keys in the database")).toBe("Remembering keys in the database");
    const cut = short("Remembering every idempotency key in the payments database table");
    expect(cut).toBe("Remembering every idempotency key in…");
    expect(cut.length).toBeLessThanOrEqual(40);
    // no dangling punctuation before the ellipsis
    expect(short("Charging at most once, even when retried, twice over")).toBe(
      "Charging at most once, even when…",
    );
    // a word ending right at the limit is kept whole
    expect(short("abcdefghi abcdefghi abcdefghi abcdefgh xyz")).toBe(
      "abcdefghi abcdefghi abcdefghi abcdefgh…",
    );
    // one word longer than the limit is cut inside it
    expect(short("x".repeat(60))).toBe(`${"x".repeat(39)}…`);
  });
});
