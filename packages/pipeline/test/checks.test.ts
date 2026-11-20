// The semantic checks behind every stage validator (Epic 07), with fixture IRs:
// each check gets a valid input (no problems) and the invalid inputs it exists
// to catch, phrased as the instruction the model receives in its repair round.
import { buildInventory } from "@himyc/inventory";
import { type ChangeInventory, LIMITS, normalizeQuote } from "@himyc/schema";
import { beforeAll, describe, expect, it } from "vitest";
import {
  type BlockIR,
  Checker,
  type ClaimIR,
  type CodeRefIR,
  ContextRegistry,
  type DiagramIR,
  IdSpace,
  localRef,
  prompts,
} from "../src";
import { blockTexts } from "../src/checks";

const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,3 +1,4 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " export { a };",
  "",
].join("\n");
// F1.H1.L1 context, L2 del, L3 add, L4 add, L5 context

let inv: ChangeInventory;
let registry: ContextRegistry;
let checker: Checker;

beforeAll(async () => {
  inv = await buildInventory(DIFF);
  registry = new ContextRegistry();
  registry.register(
    "src/caller.ts",
    "new",
    Array.from({ length: 20 }, (_, i) => `line ${i + 1}`),
    1,
    8,
  );
  checker = new Checker(inv, registry, {
    "commit-message": normalizeQuote("Retries could charge a card twice.\n\nFixes it."),
    "pr-description": normalizeQuote("The “retry” path re-sent charges."),
  });
});

const ref = (o: Partial<CodeRefIR> = {}): CodeRefIR => ({
  id: "R1",
  fileId: "F1",
  side: "new",
  from: "F1.H1.L3",
  to: "F1.H1.L4",
  emphasis: [],
  role: "primary",
  label: "",
  ...o,
});

const claim = (
  o: Omit<Partial<ClaimIR>, "evidence"> & { evidence?: Partial<ClaimIR["evidence"]> } = {},
): ClaimIR => ({
  id: "P1",
  text: "A claim.",
  ...o,
  evidence: { level: "inferred", sources: [], reasoning: "Because.", ...o.evidence },
});

const node = (id: string, o: Partial<DiagramIR["nodes"][number]> = {}) => ({
  id,
  label: id,
  sublabel: "",
  group: "",
  role: "component" as const,
  status: "unchanged" as const,
  conceptId: "",
  ...o,
});
const edge = (from: string, to: string) => ({
  from,
  to,
  label: "",
  status: "unchanged" as const,
  style: "sync" as const,
});
const diagram = (o: Partial<DiagramIR> = {}): DiagramIR => ({
  id: "d",
  kind: "flow",
  title: "",
  caption: "",
  nodes: [node("a"), node("b")],
  edges: [edge("a", "b")],
  ...o,
});
const block = (o: Partial<BlockIR>): BlockIR => ({
  type: "prose",
  text: "",
  refs: [],
  tone: "none",
  diagram: null,
  ...o,
});

describe("refs", () => {
  it("accepts refs that resolve on their side, in diff and context files", () => {
    expect(
      checker.refs(
        [
          ref(),
          ref({ id: "R2", side: "old", from: "F1.H1.L1", to: "F1.H1.L2" }),
          ref({ id: "R3", fileId: "X1", from: "2", to: "8", role: "context" }),
          ref({ id: "R4", fileId: "X1", from: "5", to: "" }),
          ref({ id: "R5", emphasis: ["F1.H1.L4"] }),
        ],
        "body",
      ),
    ).toEqual([]);
  });

  it("names each broken ref, with where it is", () => {
    expect(
      checker.refs(
        [
          ref(),
          ref(), // defined twice
          ref({ id: "R2", from: "F1.H9.L1" }),
          ref({ id: "R3", fileId: "F7" }),
          ref({ id: "R4", from: "F1.H1.L4", to: "F1.H1.L3" }),
          ref({ id: "R5", side: "old", from: "F1.H1.L3", to: "F1.H1.L4" }),
          ref({ id: "R6", emphasis: ["F1.H1.L1"] }),
          ref({ id: "R7", fileId: "X1", from: "7", to: "12" }),
          ref({ id: "R8", fileId: "X9", from: "1", to: "2" }),
        ],
        "problem.refs",
      ),
    ).toEqual([
      "problem.refs: ref id R1 is defined twice",
      "problem.refs: R2: line F1.H9.L1 is not in F1",
      "problem.refs: R3: unknown file F7",
      "problem.refs: R4: span ends (F1.H1.L3) before it starts (F1.H1.L4)",
      "problem.refs: R5: span has no lines on the old side",
      "problem.refs: R6: emphasis F1.H1.L1 is outside the span",
      "problem.refs: R7: lines 7-12 were not retrieved for src/caller.ts",
      "problem.refs: unknown context file X9",
    ]);
  });

  it("checks a ref whose id is not R-numbered under a placeholder id", () => {
    expect(localRef(ref({ id: "ref-1" })).id).toBe("R0");
    expect(localRef(ref({ id: "R12" })).id).toBe("R12");
  });

  it("reads context spans as line numbers and drops emphasis there", () => {
    expect(localRef(ref({ fileId: "X1", from: "3", to: "", emphasis: ["F1.H1.L3"] }))).toEqual({
      id: "R1",
      fileId: "X1",
      side: "new",
      span: { contextLines: { start: 3, end: 3 } },
      role: "primary",
    });
    expect(localRef(ref({ to: "" })).span).toEqual({ from: "F1.H1.L3", to: "F1.H1.L3" });
  });

  it.fails("only accepts context spans the story can keep", () => {
    // BUG: the checker reads an unreadable context line as line 1
    // (checks.ts localRef: `parseInt(r.from) || 1`), so `from: ""` passes when
    // line 1 was read; the story conversion (convert.ts Scope.codeRef) has no
    // such fallback and writes NaN, which JSON turns into null.
    const bad = ref({ fileId: "X1", from: "", to: "", role: "context" });
    const problems = checker.refs([bad], "refs");
    const converted = new IdSpace().scope().codeRef(bad).span as {
      contextLines: { start: number; end: number };
    };
    expect(problems.length > 0 || Number.isFinite(converted.contextLines.start)).toBe(true);
  });
});

describe("claims and quotes", () => {
  const refIds = new Set(["R1"]);

  it("accepts sourced observations, reasoned inferences and verbatim quotes", () => {
    expect(
      checker.claims(
        [
          claim({
            evidence: {
              level: "observed",
              sources: [{ kind: "code", ref: "R1", quote: "" }],
              reasoning: "",
            },
          }),
          claim({
            id: "P2",
            evidence: {
              level: "observed",
              // case, whitespace and smart quotes don't matter
              sources: [{ kind: "commit-message", ref: "head", quote: "retries   could charge" }],
              reasoning: "",
            },
          }),
          claim({
            id: "P3",
            evidence: {
              level: "observed",
              sources: [{ kind: "pr-description", ref: "pr", quote: 'The "retry" path' }],
              reasoning: "",
            },
          }),
          claim({ id: "P4", evidence: { level: "uncertain", reasoning: "Maybe." } }),
          // an empty quote is no quote
          claim({
            id: "P5",
            evidence: { sources: [{ kind: "issue", ref: "#1", quote: "" }] },
          }),
        ],
        refIds,
        "claims",
      ),
    ).toEqual([]);
  });

  it("asks for a source, a reason, a known ref and an exact quote", () => {
    expect(
      checker.claims(
        [
          claim({ evidence: { level: "observed", sources: [], reasoning: "" } }),
          claim({ id: "P2", evidence: { level: "inferred", reasoning: "  " } }),
          claim({ id: "P3", evidence: { sources: [{ kind: "test", ref: "R9", quote: "" }] } }),
          claim({
            id: "P4",
            evidence: { sources: [{ kind: "commit-message", ref: "head", quote: "Never said" }] },
          }),
          claim({
            id: "P5",
            evidence: { sources: [{ kind: "issue", ref: "#3", quote: "No issue text" }] },
          }),
        ],
        refIds,
        "solution.claims",
      ),
    ).toEqual([
      'solution.claims: claim P1 is "observed" but has no source; add one or downgrade it',
      'solution.claims: claim P2 is "inferred" and needs reasoning',
      "solution.claims: claim P3 cites R9, which is not one of your refs",
      'solution.claims: claim P4 quotes "Never said", which is not verbatim in the commit-message; quote exactly or use inferred',
      'solution.claims: claim P5 quotes "No issue text", which is not verbatim in the issue; quote exactly or use inferred',
    ]);
  });

  it("checks the brief's quotes against their source", () => {
    expect(
      checker.quotes(
        [
          { source: "commit-message", quote: "Fixes it." },
          { source: "commit-message", quote: "" },
          { source: "pr-description", quote: "Fixes it." },
          { source: "issue", quote: "x".repeat(100) },
        ],
        "brief.quotes",
      ),
    ).toEqual([
      'brief.quotes: quote "Fixes it." is not verbatim in the pr-description',
      `brief.quotes: quote "${"x".repeat(80)}" is not verbatim in the issue`,
    ]);
  });
});

describe("tokens", () => {
  const ids = {
    refs: new Set(["R1"]),
    claims: new Set(["P1"]),
    concepts: new Set(["C1"]),
  };

  it("accepts tokens that point at something defined", () => {
    expect(checker.tokens(["See {{ref:R1}}, {{claim:P1}} and {{concept:C1}}."], ids, "x")).toEqual(
      [],
    );
  });

  it("names each token that points at nothing", () => {
    expect(
      checker.tokens(["{{ref:R2}} {{claim:P1}}", "{{claim:P7}}", "{{concept:C9}}"], ids, "problem"),
    ).toEqual([
      "problem: {{ref:R2}} is used but no ref with id R2 is defined",
      "problem: {{claim:P7}} is used but no claim with id P7 is defined",
      "problem: {{concept:C9}} is used but no concept with id C9 is defined",
    ]);
  });
});

describe("diagrams", () => {
  const concepts = new Set(["C1"]);

  it("accepts a small, connected diagram linked to known concepts", () => {
    expect(
      checker.diagram(
        diagram({ nodes: [node("a", { conceptId: "C1" }), node("b")] }),
        concepts,
        "flow",
      ),
    ).toEqual([]);
    expect(checker.diagram(null, concepts, "solution.before")).toEqual([]);
  });

  it("names duplicate nodes, unknown concepts and dangling edges", () => {
    expect(
      checker.diagram(
        diagram({
          nodes: [node("a"), node("a"), node("b", { conceptId: "C4" })],
          edges: [edge("a", "b"), edge("b", "zz")],
        }),
        concepts,
        "flow",
      ),
    ).toEqual([
      "flow: duplicate node id a",
      "flow: node b links unknown concept C4",
      "flow: edge b→zz points to a missing node",
    ]);
  });

  it("bounds nodes, edges and sequence participants", () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => node(`n${i}`));
    expect(checker.diagram(diagram({ nodes: many(1), edges: [] }), concepts, "d")).toEqual([
      "d: a diagram needs 2–14 nodes (has 1)",
    ]);
    // the stages that draw before/after ask for at most 10
    expect(checker.diagram(diagram({ nodes: many(11), edges: [] }), concepts, "d", 10)).toEqual([
      "d: a diagram needs 2–10 nodes (has 11)",
    ]);
    const edges = Array.from({ length: LIMITS.diagramEdgesMax + 1 }, () => edge("n0", "n1"));
    expect(checker.diagram(diagram({ nodes: many(3), edges }), concepts, "d")).toEqual([
      `d: more than ${LIMITS.diagramEdgesMax} edges`,
    ]);
    expect(
      checker.diagram(diagram({ kind: "sequence", nodes: many(9), edges: [] }), concepts, "d"),
    ).toEqual([
      "d: a sequence diagram has at most 8 participants (has 9); keep the ones the flow needs, or make it a flow",
    ]);
    expect(
      checker.diagram(diagram({ kind: "flow", nodes: many(9), edges: [] }), concepts, "d"),
    ).toEqual([]);
  });
});

describe("blocks", () => {
  const refIds = new Set(["R1"]);
  const concepts = new Set(["C1"]);

  it("accepts excerpts of own refs and complete diagrams", () => {
    expect(
      checker.blocks(
        [
          block({ text: "Prose." }),
          block({ type: "excerpt", refs: ["R1"] }),
          block({ type: "diagram", diagram: diagram() }),
          block({ type: "aside", text: "Note.", tone: "caveat" }),
        ],
        refIds,
        concepts,
        "body",
      ),
    ).toEqual([]);
  });

  it("names excerpts of unknown refs and broken diagram blocks by index", () => {
    expect(
      checker.blocks(
        [
          block({ type: "excerpt", refs: ["R1", "R3"] }),
          block({ type: "diagram", diagram: null }),
          block({ type: "diagram", diagram: diagram({ edges: [edge("a", "q")] }) }),
        ],
        refIds,
        concepts,
        "problem.body",
      ),
    ).toEqual([
      "problem.body[0]: excerpt uses R3, which is not one of your refs",
      "problem.body[1]: diagram block without a diagram",
      "problem.body[2]: edge a→q points to a missing node",
    ]);
  });

  it("collects the texts a block shows, captions included", () => {
    expect(
      blockTexts([
        block({ text: "a" }),
        block({ type: "diagram", diagram: diagram({ caption: "cap {{concept:C1}}" }) }),
      ]),
    ).toEqual(["a", "", "", "cap {{concept:C1}}"]);
  });
});

describe("advisory checks", () => {
  const B = prompts.PROMPT_BUDGETS;

  it("asks for the prompt's budget only once the reader's cap is passed", () => {
    expect(
      checker.length("headline", "x".repeat(LIMITS.headline), LIMITS.headline, B.headline),
    ).toEqual([]);
    expect(
      checker.length("headline", "x".repeat(LIMITS.headline + 1), LIMITS.headline, B.headline),
    ).toEqual([`headline is ${LIMITS.headline + 1} characters; keep it under ${B.headline}`]);
    // visible length: markup and tokens don't count as characters the reader sees
    expect(
      checker.length("t", `**${"x".repeat(LIMITS.thesis)}**`, LIMITS.thesis, B.thesis),
    ).toEqual([]);
  });

  it("asks to emphasize fewer lines", () => {
    const many = Array.from({ length: LIMITS.emphasisPerRef + 1 }, (_, i) => `F1.H1.L${i}`);
    expect(checker.refAdvice([ref({ emphasis: many }), ref({ id: "R2" })], "refs")).toEqual([
      `refs: R1 emphasizes ${many.length} lines; keep it to the few (≤ 8) that matter most`,
    ]);
  });

  it("asks for shorter diagram labels, sublabels and groups", () => {
    const long = (n: number) => "y".repeat(n + 1);
    expect(
      checker.diagramAdvice(
        diagram({
          nodes: [
            node("a", { label: long(LIMITS.diagramLabel) }),
            node("b", {
              sublabel: long(LIMITS.diagramSublabel),
              group: long(LIMITS.diagramGroupLabel),
            }),
          ],
        }),
        "flow",
      ),
    ).toEqual([
      `flow: node label "${long(LIMITS.diagramLabel)}" is ${LIMITS.diagramLabel + 1} characters; keep labels under ${B.diagramLabel}`,
      `flow: sublabel of b is ${LIMITS.diagramSublabel + 1} characters; keep sublabels under ${B.diagramSublabel}`,
      `flow: group of b is ${LIMITS.diagramGroupLabel + 1} characters; keep group names under ${B.diagramGroup}`,
    ]);
    expect(checker.diagramAdvice(null, "flow")).toEqual([]);
  });

  it("asks to split long prose and asides, and checks diagrams inside blocks", () => {
    const long = "word ".repeat(LIMITS.proseBlock / 4);
    expect(
      checker.blockAdvice(
        [
          block({ text: "short" }),
          block({ type: "aside", text: long }),
          block({ type: "excerpt", text: long, refs: ["R1"] }), // a caption is not prose
          block({
            type: "diagram",
            diagram: diagram({ nodes: [node("a", { label: "z".repeat(40) }), node("b")] }),
          }),
        ],
        "body",
      ),
    ).toEqual([
      `body[1] is ${long.trim().length} characters; split it into blocks of at most ${B.proseWords} words`,
      `body[3]: node label "${"z".repeat(40)}" is 40 characters; keep labels under ${B.diagramLabel}`,
    ]);
  });
});

describe("line ids", () => {
  it("knows which annotation targets exist", () => {
    expect(checker.lineExists("F1.H1.L3")).toBe(true);
    expect(checker.lineExists("F1.H1.L6")).toBe(false);
    expect(checker.lineExists("F2.H1.L1")).toBe(false);
  });
});
