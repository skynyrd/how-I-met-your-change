import { packUnits } from "@himyc/inventory";
import { type ChangeInventory, LIMITS, parseRichText, visibleLength } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import {
  collapseWarnings,
  describeViolations,
  fitText,
  type PresentCall,
  printedHunks,
  prompts,
  stepHunks,
  stepHunksText,
  walkthroughAdvice,
} from "../src";

describe("prompt budgets", () => {
  it("ask for clearly less than the reader's caps", () => {
    const b = prompts.PROMPT_BUDGETS;
    for (const [budget, limit] of [
      [b.headline, LIMITS.headline],
      [b.thesis, LIMITS.thesis],
      [b.bridge, LIMITS.bridge],
      [b.note, LIMITS.annotation],
      [b.diagramLabel, LIMITS.diagramLabel],
      [b.diagramSublabel, LIMITS.diagramSublabel],
    ] as const)
      expect(budget).toBeLessThanOrEqual(limit * 0.86);
    expect(prompts.PRESENT).toContain(`at most ${b.note} characters`);
    expect(prompts.STRUCTURE).toContain(`≤ ${b.thesis} characters`);
  });
});

describe("fitText", () => {
  it("leaves text within the limit alone", () => {
    expect(fitText("Short.", 10)).toBe("Short.");
  });

  it("keeps whole sentences when they keep most of the text", () => {
    const t =
      "The key is derived from the order id. It never changes between retries of a payment.";
    expect(fitText(t, 60)).toBe("The key is derived from the order id.");
  });

  it("else cuts at a word and adds an ellipsis", () => {
    const out = fitText("alpha beta gamma delta epsilon zeta eta theta", 20);
    expect(out).toBe("alpha beta gamma…");
    expect(out.length).toBeLessThanOrEqual(20);
  });

  it("never leaves markup or tokens half open", () => {
    const out = fitText("Calls {{ref:R1}} then `retryWithBackoff(order, attempts)` later on", 30);
    expect((out.match(/`/g) ?? []).length % 2).toBe(0);
    expect(out).toContain("{{ref:R1}}");
    expect(visibleLength(out)).toBeLessThanOrEqual(30);
    const bold = fitText("Now **every single retry reuses the key** of the order", 25);
    expect((bold.match(/\*\*/g) ?? []).length % 2).toBe(0);
  });

  it("keeps a note that is mostly code: closes the span instead of dropping it", () => {
    const t =
      "`PaymentIntentCreateParams.builder().setCaptureMethod(PaymentIntentCreateParams.CaptureMethod.MANUAL)` holds the charge until pickup.";
    const out = fitText(t, 60);
    expect(out).toBe("`PaymentIntentCreateParams.builder().setCaptureMethod`…");
    expect(fitText(`The call ${t}`, 60)).toBe("The call `PaymentIntentCreateParams.builder()`…");
    const bold = fitText("**Every retry of a payment reuses the key of its order**, always", 30);
    expect(bold).toBe("**Every retry of a payment**…");
  });

  it("never passes the limit, never leaves a token or code span open (fuzz)", () => {
    let seed = 7;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed % n;
    };
    const pieces = [
      "word",
      "a longer word",
      "`code.call(x)`",
      "`snake_case_name`",
      "**strong text**",
      "*em*",
      "{{ref:R1}}",
      "{{claim:P2}}",
      ". ",
      ", ",
      "PaymentIntentCreateParams.CaptureMethod.MANUAL",
      "`a ** b`",
      "\n- item",
    ];
    for (let i = 0; i < 400; i++) {
      const text = Array.from({ length: 5 + rand(40) }, () => pieces[rand(pieces.length)]).join(
        " ",
      );
      const max = 10 + rand(200);
      const out = fitText(text, max);
      expect(visibleLength(out), `${max}: ${text}`).toBeLessThanOrEqual(max);
      expect(out.lastIndexOf("{{") <= out.lastIndexOf("}}"), out).toBe(true);
      expect(parseRichText(out).length).toBeGreaterThan(0);
    }
  });

  it("counts visible characters, not tokens", () => {
    const t = `{{ref:R12}} ${"x".repeat(20)}`;
    expect(fitText(t, 21)).toBe(t);
  });
});

describe("warnings", () => {
  it("describes structural problems once per kind, without paths", () => {
    const w = describeViolations([
      { code: "LENGTH", path: "concepts.C1.presentation", message: "note is 300 characters" },
      { code: "TOKEN", path: "concepts.C1.body[0]", message: "{{ref:R9}} does not resolve" },
      { code: "TOKEN", path: "concepts.C2.body[1]", message: "{{ref:R7}} does not resolve" },
      { code: "BAD_REF", path: "refs.R3", message: "R3: unknown file F9" },
    ]);
    expect(w).toEqual([
      { code: "INVALID_TOKEN", message: "2 links in the text point at nothing." },
      { code: "INVALID_BAD_REF", message: "A code reference could not be matched to the diff." },
    ]);
  });

  it("collapses repeats into one line with a count", () => {
    expect(
      collapseWarnings([
        { code: "MERGE_COMMIT", message: "A merge commit." },
        { code: "X", message: "one" },
        { code: "X", message: "two" },
        { code: "X", message: "three" },
        { code: "MERGE_COMMIT", message: "A merge commit." },
      ]),
    ).toEqual([
      { code: "MERGE_COMMIT", message: "A merge commit." },
      { code: "X", message: "one (and 2 more like it)" },
    ]);
  });
});

/** Two files: F1 with two hunks (one deletion-only), F2 with one. */
function inventory(): ChangeInventory {
  const line = (id: string, kind: "add" | "del" | "context", no: number) => ({
    id,
    kind,
    text: `line ${id}`,
    ...(kind !== "add" ? { oldNo: no } : {}),
    ...(kind !== "del" ? { newNo: no } : {}),
  });
  const hunk = (id: string, fileId: string, kinds: ("add" | "del" | "context")[]) => ({
    id,
    fileId,
    header: "@@",
    oldStart: 1,
    oldLines: kinds.length,
    newStart: 1,
    newLines: kinds.length,
    lines: kinds.map((k, i) => line(`${id}.L${i + 1}`, k, i + 1)),
  });
  const hunks = [
    hunk("F1.H1", "F1", ["context", "add", "add", "context"]),
    hunk("F1.H2", "F1", ["context", "del", "del"]),
    hunk("F2.H1", "F2", ["add", "add"]),
  ];
  const file = (id: string, path: string) => ({
    id,
    path,
    status: "modified" as const,
    isBinary: false,
    additions: 0,
    deletions: 0,
    signals: [],
  });
  return {
    version: 1,
    files: [file("F1", "lib/order_flow.dart"), file("F2", "lib/api.dart")],
    hunks,
    units: hunks.map((h, i) => ({
      id: `U${i + 1}`,
      fileId: h.fileId,
      hunkIds: [h.id],
      lineIds: h.lines.filter((l) => l.kind !== "context").map((l) => l.id),
      signals: [],
      stats: { additions: 0, deletions: 0 },
    })),
    stats: { files: 2, additions: 4, deletions: 2 },
  };
}

const present = (annotations: [string, string][], body: PresentCall["body"] = []): PresentCall => ({
  conceptId: "C1",
  body,
  why: "",
  refs: [
    {
      id: "R1",
      fileId: "F2",
      side: "new",
      from: "F2.H1.L1",
      to: "F2.H1.L2",
      emphasis: [],
      role: "primary",
      label: "",
    },
  ],
  layout: "prose-then-excerpt",
  annotations: annotations.map(([at, text]) => ({ at, text })),
  tourOrder: [],
  claims: [],
  suggestedQuestions: [],
});

describe("the walkthrough of a step", () => {
  const inv = inventory();
  const hunks = stepHunks(inv, ["U1", "U2"]);

  it("lists the step's hunks in reading order, flagging deletion-only ones", () => {
    expect(hunks.map((h) => h.id)).toEqual(["F1.H1", "F1.H2"]);
    const text = stepHunksText(hunks);
    expect(text).toContain("1. F1.H1  lib/order_flow.dart");
    expect(text).toContain(
      '2. F1.H2  lib/order_flow.dart  @@ -1,3 +1,3 @@  (deletes 2 lines only: put its note on a "-" line)',
    );
  });

  it("asks only for hunks whose changed lines the prompt shows", () => {
    // a pack capped at 3 lines per unit prints F1.H1 in full; U1+U2 as one unit
    // would leave F1.H2 a bare header
    const inv2 = inventory();
    inv2.units = [{ ...inv2.units[0]!, id: "U1", hunkIds: ["F1.H1", "F1.H2"] }];
    inv2.units[0]!.lineIds = ["F1.H1.L2", "F1.H1.L3", "F1.H2.L2", "F1.H2.L3"];
    const packed = packUnits(inv2, ["U1"], 10_000, { context: 6, maxLines: 4 }).text;
    expect(packed).toContain("@@ F1.H2");
    expect([...printedHunks(packed)]).toEqual(["F1.H1"]);
    expect([...printedHunks(packUnits(inv, ["U1", "U2", "U3"], 10_000).text)]).toEqual([
      "F1.H1",
      "F1.H2",
      "F2.H1",
    ]);
  });

  it("is fine when every hunk has a note, top to bottom", () => {
    expect(
      walkthroughAdvice(
        present([
          ["F1.H1.L2", "Adds the flow."],
          ["F1.H1.L3", "Then waits."],
          ["F1.H2.L2", "The old timer goes."],
        ]),
        hunks,
        inv,
      ),
    ).toEqual([]);
  });

  it("names the hunks without a note, including ones the body cites", () => {
    const advice = walkthroughAdvice(
      present(
        [["F1.H1.L2", "Adds the flow."]],
        [{ type: "excerpt", text: "", refs: ["R1"], tone: "none", diagram: null }],
      ),
      hunks,
      inv,
    );
    expect(advice).toEqual([
      "these hunks have no note: F1.H2 (lib/order_flow.dart), F2.H1 (lib/api.dart); add at least one note on a changed line of each, in reading order",
    ]);
  });

  it("counts a hunk cited by a {{ref}} in the prose as shown", () => {
    const advice = walkthroughAdvice(
      present(
        [
          ["F1.H1.L2", "Adds the flow."],
          ["F1.H2.L2", "The old timer goes."],
        ],
        [{ type: "prose", text: "It calls {{ref:R1}}.", refs: [], tone: "none", diagram: null }],
      ),
      hunks,
      inv,
    );
    expect(advice).toEqual([
      "this hunk has no note: F2.H1 (lib/api.dart); add at least one note on a changed line of each, in reading order",
    ]);
  });

  it("asks for deleted lines, top-to-bottom order and short notes", () => {
    const advice = walkthroughAdvice(
      present([
        ["F1.H1.L3", "Then waits."],
        ["F1.H1.L2", "x".repeat(LIMITS.annotation + 10)],
        ["F1.H2.L1", "The old timer goes."],
        ["F1.H1.L4", "Back again."],
        ["F9.H1.L1", "Nowhere."],
      ]),
      hunks,
      inv,
    );
    expect(advice).toEqual([
      "note 5 is at F9.H1.L1, which is not a diff line",
      'hunk F1.H2 only deletes code: put its note on one of its "-" lines',
      "note 2 (at F1.H1.L2) is above note 1 (at F1.H1.L3); order the notes top to bottom",
      "note 4 (at F1.H1.L4) goes back to hunk F1.H1, which earlier notes already left; keep each hunk's notes together",
      `note 2 is ${LIMITS.annotation + 10} characters; keep it under 180`,
    ]);
  });
});
