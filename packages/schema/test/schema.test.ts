import { describe, expect, it } from "vitest";
import {
  ChangeStory,
  describeCall,
  diagramGroups,
  extractTokens,
  failureFacts,
  groupOfNode,
  indexInventory,
  isExcludedModel,
  LIMITS,
  parseLineId,
  parseRichText,
  portabilityIssues,
  resolveRef,
  richTextToPlain,
  STAGE_SCHEMAS,
  sentToText,
  sequenceParticipants,
  toJsonSchema,
  validateStory,
} from "../src";
import { tinyInventory, tinyStory } from "./helpers";

describe("ids", () => {
  it("parses line ids", () => {
    expect(parseLineId("F3.H2.L14")).toEqual({ file: 3, hunk: 2, line: 14 });
    expect(parseLineId("F3.H2")).toBeNull();
  });
});

describe("rich text", () => {
  it("parses inline marks and tokens", () => {
    const [p] = parseRichText("Use `key` with **care** and *calm*, see {{ref:R5}}.");
    expect(p).toEqual({
      t: "p",
      c: [
        { t: "text", v: "Use " },
        { t: "code", v: "key" },
        { t: "text", v: " with " },
        { t: "strong", c: [{ t: "text", v: "care" }] },
        { t: "text", v: " and " },
        { t: "em", c: [{ t: "text", v: "calm" }] },
        { t: "text", v: ", see " },
        { t: "token", kind: "ref", id: "R5" },
        { t: "text", v: "." },
      ],
    });
  });
  it("parses lists and paragraphs", () => {
    const blocks = parseRichText("Intro line\ncontinues.\n\n- one\n- two");
    expect(blocks.map((b) => b.t)).toEqual(["p", "ul"]);
  });
  it("never produces markup from hostile input", () => {
    const blocks = parseRichText("<script>alert(1)</script> [x](javascript:alert(1))");
    expect(JSON.stringify(blocks)).toContain("<script>");
    expect(blocks[0]).toMatchObject({ t: "p", c: [{ t: "text" }] });
  });
  it("leaves a lone asterisk alone", () => {
    expect(richTextToPlain("a * b * c")).toBe("a * b * c");
  });
  it("extracts tokens", () => {
    expect(extractTokens("{{concept:C2}} and {{claim:P1}}")).toEqual([
      { kind: "concept", id: "C2" },
      { kind: "claim", id: "P1" },
    ]);
  });
});

describe("stage schemas", () => {
  it.each(Object.entries(STAGE_SCHEMAS))("%s is portable", (_name, schema) => {
    expect(portabilityIssues(toJsonSchema(schema))).toEqual([]);
  });
  it("flags non-portable constructs", () => {
    expect(portabilityIssues({ type: "string", pattern: "x" })).toEqual(["$.pattern"]);
  });
});

describe("resolveRef", () => {
  const idx = indexInventory(tinyInventory());
  it("resolves a span on the new side", () => {
    const r = resolveRef(
      {
        id: "R1",
        fileId: "F1",
        side: "new",
        span: { from: "F1.H1.L1", to: "F1.H1.L5" },
        role: "primary",
      },
      idx,
    );
    expect(r.ok && [r.value.startLine, r.value.endLine]).toEqual([1, 4]);
  });
  it("resolves a unit span", () => {
    const r = resolveRef(
      { id: "R2", fileId: "F1", side: "old", span: { unitId: "U1" }, role: "primary" },
      idx,
    );
    expect(r.ok && [r.value.startLine, r.value.endLine]).toEqual([2, 2]);
  });
  it("rejects unknown lines and emphasis outside the span", () => {
    expect(
      resolveRef(
        {
          id: "R3",
          fileId: "F1",
          side: "new",
          span: { from: "F1.H1.L9", to: "F1.H1.L9" },
          role: "primary",
        },
        idx,
      ).ok,
    ).toBe(false);
    expect(
      resolveRef(
        {
          id: "R4",
          fileId: "F1",
          side: "new",
          span: { from: "F1.H1.L3", to: "F1.H1.L4" },
          emphasis: ["F1.H1.L1"],
          role: "primary",
        },
        idx,
      ).ok,
    ).toBe(false);
  });
});

describe("validateStory", () => {
  it("accepts a valid story", () => {
    const story = ChangeStory.parse(tinyStory());
    expect(validateStory(story, tinyInventory())).toEqual([]);
  });

  it("detects coverage gaps and double placement", () => {
    const s = tinyStory();
    s.otherChanges = [];
    expect(validateStory(s, tinyInventory()).map((v) => v.code)).toContain("COVERAGE");
    const t = tinyStory();
    t.concepts[0]!.supportingUnitIds = ["U2"];
    expect(
      validateStory(t, tinyInventory()).some((v) => v.message.includes("placed 2 times")),
    ).toBe(true);
  });

  it("detects unresolved tokens and fabricated quotes", () => {
    const s = tinyStory();
    s.problem!.body = [{ type: "prose", text: "See {{ref:R9}}" }];
    s.problem!.claims[0]!.evidence.sources = [
      { kind: "pr-description", ref: "pr", quote: "Users were furious" },
    ];
    const codes = validateStory(s, tinyInventory()).map((v) => v.code);
    expect(codes).toContain("TOKEN");
    expect(codes).toContain("EVIDENCE");
  });

  it("checks a diagram's applications and a sequence's width", () => {
    const s = tinyStory();
    const flow = {
      id: "d",
      kind: "flow" as const,
      nodes: [
        { id: "a", label: "MenuScreen" },
        { id: "b", label: "MenuController" },
      ],
      edges: [{ from: "a", to: "b" }],
      groups: [
        { id: "g1", label: "venu-app", nodeIds: ["a", "x"] },
        { id: "g2", label: "restaurant-service", nodeIds: ["b", "a"] },
      ],
    };
    s.problem!.body = [{ type: "diagram", diagram: flow }];
    const messages = validateStory(s, tinyInventory()).map((v) => v.message);
    expect(messages).toContain("group g1 names a missing node x");
    expect(messages).toContain("node a is in two groups");
    const wide = {
      ...flow,
      kind: "sequence" as const,
      groups: [],
      nodes: Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, label: `P${i}` })),
      edges: [{ from: "n0", to: "n1" }],
    };
    s.problem!.body = [{ type: "diagram", diagram: wide }];
    expect(validateStory(s, tinyInventory()).map((v) => v.message)).toContain(
      "a sequence diagram has at most 8 participants",
    );
  });

  it("matches quotes despite whitespace and smart quotes", () => {
    const s = tinyStory();
    s.meta.description = "It’s   broken:\nretries could charge twice.";
    s.problem!.claims[0]!.evidence.sources = [
      { kind: "pr-description", ref: "pr", quote: "it's broken: retries could charge twice." },
    ];
    expect(validateStory(s, tinyInventory())).toEqual([]);
  });

  it("enforces teaching order prerequisites", () => {
    const s = tinyStory();
    const c2 = structuredClone(s.concepts[0]!);
    c2.id = "C2";
    c2.unitIds = [];
    c2.refs = [];
    c2.body = [];
    c2.relations = [{ kind: "requires", target: "C1" }];
    s.concepts.push(c2);
    s.teachingOrder = ["C2", "C1"];
    expect(validateStory(s, tinyInventory()).map((v) => v.code)).toContain("ORDER");
  });

  it("flags 'other' units used as concept subjects", () => {
    const s = tinyStory();
    s.otherChanges = [];
    s.concepts[0]!.unitIds = ["U1", "U2"];
    expect(validateStory(s, tinyInventory()).map((v) => v.code)).toContain("CLASSIFICATION");
  });

  it("measures lengths in visible characters and calls them cosmetic", () => {
    const s = tinyStory();
    const c = s.concepts[0]!;
    // a 200-character note is fine (the PRESENT prompt asks for at most 180)
    c.presentation.annotations = [{ at: "F1.H1.L2", text: "n".repeat(200) }];
    c.thesis = `${"t".repeat(LIMITS.thesis - 20)} {{ref:R1}}`;
    expect(validateStory(s, tinyInventory())).toEqual([]);
    c.presentation.annotations = [{ at: "F1.H1.L2", text: "n".repeat(LIMITS.annotation + 1) }];
    const v = validateStory(s, tinyInventory());
    expect(v.map((x) => x.code)).toEqual(["LENGTH"]);
    expect(v[0]!.message).toBe(`note is ${LIMITS.annotation + 1} characters (limit 240)`);
  });
});

describe("modelLabel", () => {
  it("names models readably", async () => {
    const { modelLabel, isModelAlias } = await import("../src/models");
    expect(modelLabel("claude-opus-5-5")).toBe("Opus 5.5");
    expect(modelLabel("claude-haiku-4-5-20251001")).toBe("Haiku 4.5");
    expect(modelLabel("claude-fable-5-1")).toBe("Fable 5.1");
    expect(modelLabel("claude-3-5-sonnet-20241022")).toBe("Sonnet 3.5");
    expect(modelLabel("us.anthropic.claude-sonnet-5-5-v1:0")).toBe("Sonnet 5.5");
    expect(modelLabel("claude-opus-5-5[1m]")).toBe("Opus 5.5");
    expect(modelLabel("opus")).toBe("Opus");
    expect(modelLabel("gpt-x")).toBe("gpt-x");
    expect(isModelAlias("sonnet")).toBe(true);
    expect(isModelAlias("claude-sonnet-5-5")).toBe(false);
  });
});

describe("highestEffort", () => {
  it("names the effort a story was told at", async () => {
    const { highestEffort } = await import("../src/models");
    expect(highestEffort(["high", "xhigh", "low", undefined])).toBe("xhigh");
    expect(highestEffort(["max", "high"])).toBe("max");
    expect(highestEffort([undefined])).toBeUndefined();
    expect(highestEffort([])).toBeUndefined();
  });
});

describe("model calls in words", () => {
  it("says what each call is for", () => {
    expect(describeCall("triage:2")).toBe("Sorting the changes, batch 2");
    expect(describeCall("present:C3")).toBe("Writing step C3");
    expect(describeCall("present:C3:notes")).toBe("Notes for skipped blocks of C3");
    expect(describeCall("assemble:shorten")).toBe("Shortening long texts");
    expect(describeCall("investigate")).toBe("Looking around the repository");
  });

  it("lists the facts behind a failed call, leaving out what is unknown", () => {
    expect(
      failureFacts({
        call: "Sorting the changes, batch 2",
        model: "Haiku 4.5",
        doing: "Claude Code never started answering",
        waitedMs: 600_000,
        log: "/data/logs/x-triage_2.jsonl",
      }),
    ).toEqual([
      ["Call", "Sorting the changes, batch 2"],
      ["Model", "Haiku 4.5"],
      ["What it was doing", "Claude Code never started answering"],
      ["Waited", "10 min"],
      ["Log", "/data/logs/x-triage_2.jsonl"],
    ]);
    expect(failureFacts(undefined)).toEqual([]);
  });
});

describe("what a run sends code to", () => {
  it("says it once when sorting uses the same model", () => {
    expect(
      sentToText([
        { label: "Opus 5.5", effort: "xhigh", role: "analysis and writing" },
        { label: "Opus 5.5", effort: "xhigh", role: "sorting" },
      ]),
    ).toEqual(["Opus 5.5 at xhigh effort for the analysis, writing and sorting"]);
    expect(
      sentToText([
        { label: "Opus 5.5", role: "analysis and writing" },
        { label: "Sonnet 5.5", role: "sorting" },
      ]),
    ).toEqual(["Opus 5.5 for the analysis and writing", "Sonnet 5.5 for sorting the changes"]);
  });

  it("never offers Haiku", () => {
    expect(isExcludedModel("haiku")).toBe(true);
    expect(isExcludedModel("claude-haiku-4-5-20251001")).toBe(true);
    expect(isExcludedModel("claude-opus-5-5")).toBe(false);
  });
});

describe("diagram groups and sequence participants", () => {
  const spec = {
    id: "d",
    kind: "sequence" as const,
    nodes: [
      { id: "guest", label: "Guest" },
      { id: "screen", label: "MenuScreen" },
      { id: "api", label: "MenuController" },
      { id: "resolver", label: "PublishedMenuResolver" },
    ],
    edges: [],
    groups: [
      { id: "g1", label: "venu-app", nodeIds: ["screen", "resolver", "gone"] },
      { id: "g2", label: "restaurant-service", nodeIds: ["api", "screen"] },
      { id: "g3", label: "empty", nodeIds: [] },
    ],
  };

  it("draws only known nodes, each in its first group, and no empty group", () => {
    expect(diagramGroups(spec)).toEqual([
      { id: "g1", label: "venu-app", nodeIds: ["screen", "resolver"] },
      { id: "g2", label: "restaurant-service", nodeIds: ["api"] },
    ]);
    expect(groupOfNode(spec).get("screen")?.label).toBe("venu-app");
    expect(groupOfNode(spec).has("guest")).toBe(false);
  });

  it("puts an application's participants side by side", () => {
    expect(sequenceParticipants(spec).map((n) => n.id)).toEqual([
      "guest",
      "screen",
      "resolver",
      "api",
    ]);
  });
});
