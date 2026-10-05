import { describe, expect, it } from "vitest";
import { fileOverview, groupBlocks } from "../src/story/reader/groups";
import {
  breakAfterFor,
  columnsFor,
  decideLayouts,
  MIN_SPLIT_COLS,
  parseViewPref,
  quantize,
  wrapRows,
} from "../src/story/reader/layout";
import { type DiffBlock, type Line, type Note, splitRows } from "../src/story/walkthrough";

/** A diff block from `[kind, text]` lines, numbered from `start`. */
function block(
  key: string,
  path: string,
  lines: [Line["kind"], string][],
  { start = 1, header = `@@ -${start},9 +${start},9 @@` } = {},
): DiffBlock {
  let o = start;
  let n = start;
  const ls = lines.map(([kind, text], i) => ({
    id: `${key}.L${i + 1}`,
    kind,
    text,
    ...(kind !== "add" ? { oldNo: o++ } : {}),
    ...(kind !== "del" ? { newNo: n++ } : {}),
  }));
  return {
    key,
    fileId: path,
    path,
    language: "kotlin",
    header,
    context: false,
    rows: splitRows(ls),
    lines: ls,
    emphasis: new Set(),
  };
}

const KOTLIN_LONG = [
  ["context", "            PaymentIntentCreateParams.builder()"],
  [
    "del",
    "                .setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL)   // D2: hold now, capture on accept",
  ],
  [
    "add",
    "                .setCaptureMethod(if (order.acceptRequired) PaymentIntentCreateParams.CaptureMethod.MANUAL else PaymentIntentCreateParams.CaptureMethod.AUTOMATIC)",
  ],
  ["context", "                .build()"],
] as [Line["kind"], string][];

const SHORT = [
  ["context", "  const a = 1;"],
  ["del", "  return a;"],
  ["add", "  return a + 1;"],
] as [Line["kind"], string][];

describe("wrapping a line of code", () => {
  it("takes one row when it fits", () => {
    expect(wrapRows("const a = 1;", 40)).toBe(1);
    expect(wrapRows("x".repeat(40), 40)).toBe(1);
  });

  it("breaks at spaces, continuation rows hanging under the indentation", () => {
    // 4 columns of indentation: continuation rows have 40 - 6 = 34 columns
    const text = `    ${"word ".repeat(20).trim()}`;
    expect(text.length).toBe(103);
    expect(wrapRows(text, 40)).toBe(3);
  });

  it("breaks a long name anywhere when it has to", () => {
    expect(wrapRows("a".repeat(100), 40)).toBe(3);
  });

  it("uses the break points of long lines (member accesses, brackets, commas)", () => {
    const call = "builder.setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL).build()";
    expect(wrapRows(call, 30)).toBeGreaterThanOrEqual(3);
    expect(wrapRows(call, 90)).toBe(1);
  });

  it("never leaves the indentation alone on a first row", () => {
    // 12 columns of indentation, then a 44-character call with no space in it:
    // the first row holds code beside the indentation, broken at a member access
    const text = `${" ".repeat(12)}.setAmount(order.totalAmount.toMinorUnits())`;
    expect(wrapRows(text, 40)).toBe(2);
    // the same line drawn with its indentation at half width (a phone) fits better
    expect(wrapRows(text, 34, { indentScale: 0.5, breakAfter: 34 })).toBe(2);
    expect(wrapRows(text, 50, { indentScale: 0.5 })).toBe(1);
  });

  it("offers break points to lines longer than a narrow column", () => {
    // 56 characters: below WBR_MIN, but longer than a phone's 33 columns
    const text = `${" ".repeat(12)}.setAmount(order.totalAmount.toMinorUnits())`;
    expect(breakAfterFor(33)).toBe(33);
    expect(breakAfterFor(200)).toBe(60);
    expect(breakAfterFor(4)).toBe(16);
    // at 33 columns: '.setAmount(order' | '.totalAmount' | '.toMinorUnits())'
    expect(wrapRows(text, 33, { breakAfter: breakAfterFor(33) })).toBe(3);
  });
});

describe("split or unified, per file", () => {
  const roomy = { split: 160, unified: 320 };
  const laptop = { split: 64, unified: 140 };

  it("splits a file whose lines fit, unifies a file with long lines", () => {
    const blocks = [
      block("A.H1", "A.kt", KOTLIN_LONG),
      block("A.H2", "A.kt", SHORT, { start: 40 }),
      block("B.H1", "b.ts", SHORT),
    ];
    const at = decideLayouts(blocks, laptop, "auto");
    // all of A.kt's blocks share a layout, even its short hunk
    expect(at.get("A.H1")).toMatchObject({ view: "unified", reason: "long lines" });
    expect(at.get("A.H2")).toMatchObject({ view: "unified", reason: "long lines" });
    expect(at.get("B.H1")).toMatchObject({ view: "split" });
    expect(at.get("B.H1")?.reason).toBeUndefined();
    // on a very wide pane the Kotlin fits too
    expect(decideLayouts(blocks, roomy, "auto").get("A.H1")?.view).toBe("split");
  });

  it("shows a block with one side in one column, and says why", () => {
    const fresh = block(
      "N.H1",
      "New.kt",
      [
        ["add", "package a"],
        ["add", "class A"],
      ],
      { header: "@@ -0,0 +1,2 @@" },
    );
    const gone = block("D.H1", "Old.kt", [["del", "class B"]], { header: "@@ -1,1 +0,0 @@" });
    for (const pref of ["auto", "split", "unified"] as const) {
      const at = decideLayouts([fresh, gone], roomy, pref);
      expect(at.get("N.H1")).toMatchObject({ view: "unified", oneSide: "new", reason: "new file" });
      expect(at.get("D.H1")).toMatchObject({ view: "unified", oneSide: "old", reason: "deleted" });
    }
  });

  it("keeps an explicit choice, except a split too narrow to read", () => {
    const blocks = [block("A.H1", "A.kt", KOTLIN_LONG)];
    expect(decideLayouts(blocks, laptop, "split").get("A.H1")?.view).toBe("split");
    expect(decideLayouts(blocks, roomy, "unified").get("A.H1")?.view).toBe("unified");
    const narrow = decideLayouts(blocks, { split: MIN_SPLIT_COLS, unified: 60 }, "split");
    expect(narrow.get("A.H1")).toMatchObject({ view: "unified", reason: "narrow" });
  });

  it("counts the rows a block takes, for its placeholder", () => {
    const b = block("B.H1", "b.ts", SHORT);
    expect(decideLayouts([b], roomy, "split").get("B.H1")?.rows).toBe(2);
    expect(decideLayouts([b], roomy, "unified").get("B.H1")?.rows).toBe(3);
    expect(
      decideLayouts([block("A.H1", "A.kt", KOTLIN_LONG)], laptop, "unified").get("A.H1")?.rows,
    ).toBeGreaterThan(4);
  });

  it("gives each block the break-point threshold of its columns", () => {
    const b = block("B.H1", "b.ts", SHORT);
    expect(decideLayouts([b], roomy, "split").get("B.H1")?.breakAfter).toBe(60);
    const phone = { split: 16, unified: 36, indentScale: 0.5 };
    // unified, two number columns of 2 digits: 32 columns of code
    expect(decideLayouts([b], phone, "auto").get("B.H1")).toMatchObject({
      view: "unified",
      breakAfter: 32,
    });
  });

  it("measures columns in steps of four", () => {
    expect(quantize(63.9)).toBe(60);
    const c = columnsFor(1000, 7.5, 16, 1.6);
    expect(c.split % 4).toBe(0);
    expect(c.unified % 4).toBe(0);
    expect(c.unified).toBeGreaterThan(2 * c.split);
    expect(c.indentScale).toBeUndefined();
    // a phone: slimmer line numbers, indentation at half width
    const phone = columnsFor(358, 7.4, 16, 2, true);
    expect(phone.indentScale).toBe(0.5);
    expect(phone.unified).toBeGreaterThan(columnsFor(358, 7.4, 16, 2).unified);
    expect(parseViewPref("auto")).toBe("auto");
    expect(parseViewPref("split")).toBe("split");
    expect(parseViewPref("sideways")).toBeNull();
  });
});

describe("a big step at a glance", () => {
  it("groups consecutive hunks of a file, counting the lines between them", () => {
    const blocks = [
      block("A.H1", "A.kt", SHORT, { start: 10 }),
      block("A.H2", "A.kt", SHORT, { start: 30 }),
      block("B.H1", "b.ts", SHORT),
      block("A.H3", "A.kt", SHORT, { start: 80 }),
    ];
    const g = groupBlocks(blocks);
    // A.H1 is followed by another hunk of its file: the two read as one card
    expect(g.get("A.H1")).toEqual({ first: true, gap: null, more: true });
    // A.H1 ends at new line 11, A.H2 starts at 30: 18 lines between
    expect(g.get("A.H2")).toEqual({ first: false, gap: 18 });
    expect(g.get("B.H1")?.first).toBe(true);
    expect(g.get("A.H3")?.first).toBe(true);
  });

  it("lists each file once with its counts and notes", () => {
    const blocks = [
      block("A.H1", "A.kt", SHORT),
      block("A.H2", "A.kt", SHORT, { start: 30 }),
      block("B.H1", "b.ts", KOTLIN_LONG),
    ];
    const note = (n: number, blockKey: string): Note => ({
      n,
      blockKey,
      lineId: `${blockKey}.L2`,
      side: "new",
      text: "",
      source: "summary",
    });
    const files = fileOverview(blocks, [note(1, "A.H1"), note(2, "A.H2"), note(3, "B.H1")]);
    expect(files.map((f) => [f.path, f.additions, f.deletions, f.notes])).toEqual([
      ["A.kt", 2, 2, [1, 2]],
      ["b.ts", 1, 1, [3]],
    ]);
    expect(files[0]?.firstBlock).toBe("A.H1");
  });
});
