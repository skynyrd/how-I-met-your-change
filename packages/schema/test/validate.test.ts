import { describe, expect, it } from "vitest";
import {
  type ChangeStory,
  type DiagramSpec,
  type Evidence,
  formatViolations,
  LIMITS,
  normalizeQuote,
  quoteCorpus,
  validateStory,
  visibleLength,
} from "../src";
import { tinyInventory, tinyStory } from "./helpers";

const run = (s: ChangeStory) => validateStory(s, tinyInventory());
const messages = (s: ChangeStory) => run(s).map((v) => v.message);

const diagram = (over: Partial<DiagramSpec> = {}): DiagramSpec => ({
  id: "d",
  kind: "flow",
  nodes: [
    { id: "a", label: "Checkout" },
    { id: "b", label: "Stripe" },
  ],
  edges: [{ from: "a", to: "b" }],
  ...over,
});

const withBodyDiagram = (d: DiagramSpec) => {
  const s = tinyStory();
  s.problem!.body = [{ type: "diagram", diagram: d }];
  return s;
};

describe("validateStory: refs", () => {
  it("flags a ref id used twice across story and concept refs", () => {
    const s = tinyStory();
    s.storyRefs = [structuredClone(s.concepts[0]!.refs[0]!)];
    expect(run(s)).toContainEqual({
      code: "UNKNOWN_ID",
      path: "refs.R1",
      message: "duplicate ref id R1",
    });
  });

  it("reports a ref that does not resolve as BAD_REF with the resolver's reason", () => {
    const s = tinyStory();
    s.concepts[0]!.refs[0]!.span = { from: "F1.H1.L4", to: "F1.H1.L2" };
    expect(run(s)).toContainEqual({
      code: "BAD_REF",
      path: "refs.R1",
      message: "R1: span ends (F1.H1.L2) before it starts (F1.H1.L4)",
    });
  });

  it("caps emphasized lines per ref", () => {
    const s = tinyStory();
    s.concepts[0]!.refs[0]!.emphasis = Array.from(
      { length: LIMITS.emphasisPerRef + 1 },
      () => "F1.H1.L3",
    );
    expect(run(s)).toContainEqual({
      code: "LENGTH",
      path: "refs.R1.emphasis",
      message: `more than ${LIMITS.emphasisPerRef} emphasized lines`,
    });
  });

  it("flags excerpts of unknown refs and checks their captions' tokens", () => {
    const s = tinyStory();
    s.concepts[0]!.body = [{ type: "excerpt", refs: ["R1", "R7"], caption: "see {{concept:C9}}" }];
    expect(run(s)).toEqual([
      { code: "UNKNOWN_ID", path: "concepts.C1.body[0]", message: "excerpt ref R7 unknown" },
      { code: "TOKEN", path: "concepts.C1.body[0]", message: "{{concept:C9}} does not resolve" },
    ]);
  });
});

describe("validateStory: diagrams", () => {
  it("accepts a well-formed diagram", () => {
    expect(run(withBodyDiagram(diagram()))).toEqual([]);
  });

  it("flags duplicate nodes and edges to missing nodes", () => {
    const d = diagram({
      nodes: [
        { id: "a", label: "A" },
        { id: "a", label: "A again" },
      ],
      edges: [{ from: "a", to: "zz" }],
    });
    expect(messages(withBodyDiagram(d))).toEqual([
      "duplicate node id a",
      "edge a→zz references a missing node",
    ]);
  });

  it("enforces the node and edge counts", () => {
    expect(
      messages(withBodyDiagram(diagram({ nodes: [{ id: "a", label: "A" }], edges: [] }))),
    ).toEqual([`diagram must have ${LIMITS.diagramNodesMin}–${LIMITS.diagramNodesMax} nodes`]);
    const many = Array.from({ length: LIMITS.diagramNodesMax + 1 }, (_, i) => ({
      id: `n${i}`,
      label: `N${i}`,
    }));
    expect(messages(withBodyDiagram(diagram({ nodes: many, edges: [] })))).toContain(
      `diagram must have ${LIMITS.diagramNodesMin}–${LIMITS.diagramNodesMax} nodes`,
    );
    const edges = Array.from({ length: LIMITS.diagramEdgesMax + 1 }, () => ({
      from: "a",
      to: "b",
    }));
    expect(messages(withBodyDiagram(diagram({ edges })))).toEqual([
      `diagram has more than ${LIMITS.diagramEdgesMax} edges`,
    ]);
  });

  it("calls long labels, sublabels and group names cosmetic LENGTH problems", () => {
    const d = diagram({
      nodes: [
        { id: "a", label: "x".repeat(LIMITS.diagramLabel + 1) },
        { id: "b", label: "B", sublabel: "s".repeat(LIMITS.diagramSublabel + 1) },
      ],
      groups: [{ id: "g", label: "g".repeat(LIMITS.diagramGroupLabel + 1), nodeIds: ["a"] }],
    });
    const v = run(withBodyDiagram(d));
    expect(v.map((x) => x.code)).toEqual(["LENGTH", "LENGTH", "LENGTH"]);
    expect(v[1]!.message).toBe(`sublabel of b is longer than ${LIMITS.diagramSublabel} characters`);
  });

  it("flags node links to unknown concepts and refs", () => {
    const d = diagram({
      nodes: [
        { id: "a", label: "A", conceptId: "C1", codeRef: "R1" },
        { id: "b", label: "B", conceptId: "C5", codeRef: "R5" },
      ],
    });
    expect(messages(withBodyDiagram(d))).toEqual([
      "node b links unknown concept C5",
      "node b links unknown ref R5",
    ]);
  });

  it("checks diagram captions for tokens", () => {
    expect(run(withBodyDiagram(diagram({ caption: "via {{ref:R4}}" })))).toEqual([
      { code: "TOKEN", path: "problem.body[0].caption", message: "{{ref:R4}} does not resolve" },
    ]);
  });

  it("checks both sides of a before/after block and of the solution's beforeAfter", () => {
    const s = tinyStory();
    const bad = diagram({ edges: [{ from: "a", to: "nope" }] });
    s.problem!.body = [
      { type: "before-after", value: { before: diagram(), after: bad, morph: true } },
    ];
    s.solution = {
      headline: "Key every charge",
      body: [],
      claims: [],
      whyItWorks: "Stripe dedupes by {{ref:R1}}.",
      beforeAfter: { before: bad, after: diagram(), morph: false },
    };
    expect(run(s).map((v) => v.path)).toEqual([
      "problem.body[0].after",
      "solution.beforeAfter.before",
    ]);
  });

  // BUG: a group naming a missing node is reported twice — once by the
  // grouping loop ("names a missing node") and again by a second loop
  // ("references missing node") — see packages/schema/src/validate.ts:206-208.
  it.fails("reports a group's missing node once", () => {
    const d = diagram({ groups: [{ id: "g", label: "App", nodeIds: ["a", "ghost"] }] });
    expect(messages(withBodyDiagram(d))).toEqual(["group g names a missing node ghost"]);
  });
});

describe("validateStory: evidence", () => {
  const claimWith = (s: ChangeStory, evidence: Evidence) => {
    s.problem!.claims[0]!.evidence = evidence;
    return run(s);
  };

  it("requires a source for observed claims and reasoning for the rest", () => {
    expect(claimWith(tinyStory(), { level: "observed", sources: [] })).toEqual([
      {
        code: "EVIDENCE",
        path: "problem.claims[0]",
        message: "observed claims need at least one source",
      },
    ]);
    expect(claimWith(tinyStory(), { level: "inferred", sources: [], reasoning: "  " })).toEqual([
      { code: "EVIDENCE", path: "problem.claims[0]", message: "inferred claims need reasoning" },
    ]);
    expect(
      claimWith(tinyStory(), { level: "uncertain", sources: [], reasoning: "Only a guess." }),
    ).toEqual([]);
  });

  it("checks code evidence against known refs", () => {
    expect(
      claimWith(tinyStory(), {
        level: "observed",
        sources: [
          { kind: "code", codeRef: "R1" },
          { kind: "test", codeRef: "R8", quote: "anything" },
        ],
      }),
    ).toEqual([
      { code: "UNKNOWN_ID", path: "problem.claims[0]", message: "evidence ref R8 unknown" },
    ]);
  });

  it("finds quotes in commit bodies and linked issues, not across kinds", () => {
    const s = tinyStory();
    s.meta.commits[0]!.body = "Stripe deduplicates on the Idempotency-Key header.";
    s.meta.linkedIssues = [
      { ref: "#4", title: "Double charges", body: "A customer was charged twice" },
    ];
    expect(
      claimWith(s, {
        level: "observed",
        sources: [
          { kind: "commit-message", ref: "b", quote: "deduplicates on the idempotency-key header" },
          { kind: "issue", ref: "#4", quote: "charged twice" },
        ],
      }),
    ).toEqual([]);
    expect(
      claimWith(s, {
        level: "observed",
        sources: [{ kind: "pr-description", ref: "pr", quote: "charged twice" }],
      }).map((v) => v.code),
    ).toEqual(["EVIDENCE"]);
  });

  it("never accepts a quote from a review comment (none are collected)", () => {
    expect(
      claimWith(tinyStory(), {
        level: "observed",
        sources: [{ kind: "review-comment", ref: "c1", quote: "LGTM" }],
      }),
    ).toEqual([
      {
        code: "EVIDENCE",
        path: "problem.claims[0]",
        message: 'quote not found verbatim in review-comment: "LGTM"',
      },
    ]);
  });

  it("truncates long fabricated quotes in the message", () => {
    const quote = "q".repeat(100);
    const [v] = claimWith(tinyStory(), {
      level: "observed",
      sources: [{ kind: "pr-description", ref: "pr", quote }],
    });
    expect(v!.message).toBe(`quote not found verbatim in pr-description: "${"q".repeat(60)}"`);
  });
});

describe("validateStory: concepts, coverage and classification", () => {
  it("flags unknown units, relation targets, annotation lines and tour refs", () => {
    const s = tinyStory();
    const c = s.concepts[0]!;
    c.supportingUnitIds = ["U9"];
    c.relations = [{ kind: "calls", target: "C7" }];
    c.presentation.annotations = [{ at: "F1.H1.L77", text: "note" }];
    c.presentation.tourOrder = ["R1", "R2"];
    expect(run(s)).toEqual([
      { code: "UNKNOWN_ID", path: "concepts.C1.supportingUnitIds", message: "unknown unit U9" },
      { code: "UNKNOWN_ID", path: "concepts.C1.relations", message: "unknown concept C7" },
      {
        code: "UNKNOWN_ID",
        path: "concepts.C1.presentation",
        message: "annotation line F1.H1.L77 unknown",
      },
      {
        code: "UNKNOWN_ID",
        path: "concepts.C1.presentation.tourOrder",
        message: "ref R2 is not on this concept",
      },
    ]);
  });

  it("flags a unit placed in an other-changes group that doesn't exist", () => {
    const s = tinyStory();
    s.otherChanges[0]!.unitIds = ["U2", "U42"];
    expect(run(s)).toEqual([
      { code: "UNKNOWN_ID", path: "otherChanges.G1", message: "unknown unit U42" },
    ]);
  });

  it("lets a partial story leave units unassigned and meaningful units unplaced", () => {
    const s = tinyStory();
    s.status = "partial";
    s.concepts[0]!.unitIds = [];
    s.otherChanges = [];
    expect(run(s)).toEqual([]);
    s.status = "complete";
    expect(run(s).map((v) => [v.code, v.path])).toEqual([
      ["COVERAGE", "coverage"],
      ["CLASSIFICATION", "classification.U1"],
    ]);
  });

  it("does not count a supporting placement as the subject of a concept", () => {
    const s = tinyStory();
    const c = s.concepts[0]!;
    c.supportingUnitIds = ["U1"];
    c.unitIds = [];
    expect(run(s)).toContainEqual({
      code: "CLASSIFICATION",
      path: "classification.U1",
      message: "meaningful unit is not the subject of any concept",
    });
  });

  it("flags classifications of unknown units", () => {
    const s = tinyStory();
    s.classification.U9 = { tier: "other", category: "lockfile", summary: "", confidence: 1 };
    expect(run(s)).toEqual([
      { code: "UNKNOWN_ID", path: "classification.U9", message: "unknown unit U9" },
    ]);
  });

  it.each([
    ["missing a concept", []],
    ["repeating a concept", ["C1", "C1"]],
    ["naming an unknown concept", ["C2"]],
  ])("rejects a teaching order %s", (_why, order) => {
    const s = tinyStory();
    s.teachingOrder = order;
    expect(run(s)).toContainEqual({
      code: "ORDER",
      path: "teachingOrder",
      message: "teachingOrder must be a permutation of the concept ids",
    });
  });

  it("checks the length of headline, thesis and both bridge texts", () => {
    const s = tinyStory();
    s.headline = "h".repeat(LIMITS.headline + 1);
    s.concepts[0]!.bridge = { learned: "l".repeat(241), next: "n".repeat(241) };
    expect(run(s).map((v) => v.path)).toEqual([
      "headline",
      "concepts.C1.bridge.learned",
      "concepts.C1.bridge.next",
    ]);
  });
});

describe("validateStory: synthesis", () => {
  it("checks the summary, the flow diagram and the key pieces", () => {
    const s = tinyStory();
    s.synthesis = {
      summary: "Everything hinges on {{concept:C1}} and {{claim:P9}}.",
      flow: diagram({ nodes: [{ id: "a", label: "A" }], edges: [] }),
      answers: {
        problem: "",
        affected: "",
        solution: "",
        whyItWorks: "",
        keyPieces: [
          { conceptId: "C1", oneLiner: "keys" },
          { conceptId: "C3", oneLiner: "ghost" },
        ],
        connections: "",
        otherChanges: "",
      },
    };
    expect(run(s)).toEqual([
      { code: "TOKEN", path: "synthesis.summary", message: "{{claim:P9}} does not resolve" },
      { code: "DIAGRAM", path: "synthesis.flow", message: "diagram must have 2–14 nodes" },
      { code: "UNKNOWN_ID", path: "synthesis.answers.keyPieces", message: "unknown concept C3" },
    ]);
  });
});

describe("helpers", () => {
  it("normalizes dashes, quotes, whitespace and case for quote matching", () => {
    expect(normalizeQuote("  “Don’t” — ever\n\tRETRY ")).toBe('"don\'t" - ever retry');
  });

  it("builds the corpus each evidence kind is matched against", () => {
    const c = quoteCorpus(tinyStory());
    expect(c["pr-description"]).toBe("make retries safe retries could charge a card twice.");
    expect(c["commit-message"]).toBe("add idempotency key");
    expect(c.issue).toBe("");
    expect(c["review-comment"]).toBe("");
  });

  it("measures visible length without tokens and markup", () => {
    expect(visibleLength("**bold** {{ref:R1}}")).toBeLessThan("**bold** {{ref:R1}}".length);
  });

  it("formats violations one per line", () => {
    expect(
      formatViolations([
        { code: "TOKEN", path: "a", message: "m1" },
        { code: "ORDER", path: "b", message: "m2" },
      ]),
    ).toBe("- [TOKEN] a: m1\n- [ORDER] b: m2");
    expect(formatViolations([])).toBe("");
  });
});
