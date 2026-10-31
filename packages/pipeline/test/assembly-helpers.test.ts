// The pieces prompts and stories are assembled from (Epic 07): the context
// sections every stage reads (context.ts), the conversion of stage IRs into
// story blocks with story-global ids (convert.ts), and the cosmetic fitting
// of a finished story to the reader's caps (fit.ts fitStory).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildInventory } from "@himyc/inventory";
import {
  type ChangeMeta,
  type ChangeStory,
  type DiagramSpec,
  LIMITS,
  type SourceRef,
  type Violation,
  visibleLength,
} from "@himyc/schema";
import { describe, expect, it } from "vitest";
import {
  type BlockIR,
  type ClaimIR,
  ContextRegistry,
  changeHeader,
  type DiagramIR,
  describeViolations,
  fitStory,
  IdSpace,
  type InvestigateCall,
  repoGist,
  type StructureCall,
  section,
} from "../src";
import {
  classificationTable,
  conceptsText,
  contextWindowsText,
  findingsText,
} from "../src/context";

const meta = (o: Partial<ChangeMeta> = {}): ChangeMeta => ({
  title: "Make retries safe",
  authors: [{ name: "Ada Lovelace", login: "ada" }, { name: "Grace Hopper" }],
  baseSha: "a".repeat(40),
  headSha: "b".repeat(40),
  commits: [],
  linkedIssues: [],
  ...o,
});
const SOURCE: SourceRef = {
  kind: "github-pr",
  host: "github.com",
  owner: "acme",
  repo: "shop",
  number: 42,
};

const get = (text: string, name: string) =>
  new RegExp(`<${name}>\\n([\\s\\S]*?)\\n</${name}>`).exec(text)?.[1];

describe("changeHeader", () => {
  it("tells the source, title, authors (by login when known) and labels", () => {
    const h = changeHeader(
      SOURCE,
      meta({ url: "https://example.test/pr/42", labels: ["payments", "bug"] }),
    );
    expect(get(h, "change")).toBe(
      [
        "Source: acme/shop#42 (https://example.test/pr/42)",
        "Title: Make retries safe",
        "Authors: ada, Grace Hopper",
        "Labels: payments, bug",
      ].join("\n"),
    );
  });

  it("says (none) for a missing description and commit list, and has no issues section", () => {
    const h = changeHeader(SOURCE, meta({ authors: [], description: "   " }));
    expect(get(h, "change")).toContain("Authors: unknown");
    expect(get(h, "pr_description")).toBe("(none)");
    expect(get(h, "commit_messages")).toBe("(none)");
    expect(h).not.toContain("<linked_issues>");
  });

  it("clips long texts and keeps only the last 30 commits, bodies indented", () => {
    const commits = Array.from({ length: 35 }, (_, i) => ({
      sha: `${String(i).padStart(2, "0")}${"c".repeat(38)}`,
      subject: `commit ${i}`,
      author: { name: "A" },
      ...(i === 34 ? { body: `line one\nline two\n${"x".repeat(900)}` } : {}),
    }));
    const h = changeHeader(SOURCE, meta({ description: "d".repeat(7000), commits }));
    const desc = get(h, "pr_description")!;
    expect(desc).toBe(`${"d".repeat(6000)}\n… (truncated)`);
    const lines = get(h, "commit_messages")!.split("\n");
    expect(lines[0]).toBe(`- 05cccccccc commit 5`);
    expect(lines.filter((l) => l.startsWith("- "))).toHaveLength(30);
    // a body is clipped to 800 characters and indented under its subject
    expect(lines.slice(-5)).toEqual([
      "- 34cccccccc commit 34",
      "  line one",
      "  line two",
      `  ${"x".repeat(800 - "line one\nline two\n".length)}`,
      "  … (truncated)",
    ]);
  });

  it("lists linked issues with their clipped bodies", () => {
    const h = changeHeader(
      SOURCE,
      meta({
        linkedIssues: [
          { ref: "#7", title: "Double charges", body: "b".repeat(2500) },
          { ref: "#9", title: "No body" },
        ],
      }),
    );
    const issues = get(h, "linked_issues")!;
    expect(issues).toBe(`#7 Double charges\n${"b".repeat(2000)}\n… (truncated)\n\n#9 No body`);
  });
});

describe("repoGist", () => {
  it("summarizes the README, manifests and top-level layout", () => {
    const g = repoGist({
      readme: { path: "README.md", text: "r".repeat(3000) },
      manifests: [
        { path: "package.json", content: "{}" },
        { path: "go.mod", content: "module x" },
      ],
      topLevelTree: Array.from({ length: 90 }, (_, i) => `dir${i}`),
    });
    const body = get(g, "repository")!;
    expect(body.startsWith(`README (README.md):\n${"r".repeat(2500)}\n… (truncated)`)).toBe(true);
    expect(body).toContain("Manifests: package.json, go.mod");
    expect(body).toContain("dir79");
    expect(body).not.toContain("dir80");
  });

  it("says when there is no context", () => {
    expect(repoGist({ manifests: [], topLevelTree: [] })).toBe(
      "<repository>\n(no context)\n</repository>",
    );
  });
});

describe("stage context tables", () => {
  const DIFF = [
    "diff --git a/a.ts b/a.ts",
    "--- a/a.ts",
    "+++ b/a.ts",
    "@@ -1 +1 @@ function a() {",
    "-x",
    "+y",
    "diff --git a/b.ts b/b.ts",
    "--- a/b.ts",
    "+++ b/b.ts",
    "@@ -1 +1 @@",
    "-p",
    "+q",
    "",
  ].join("\n");

  it("lists the classification, with symbols, filtered by tier", async () => {
    const inv = await buildInventory(DIFF);
    const cls = {
      U1: { tier: "meaningful", category: "business-logic", summary: "Changes a", confidence: 1 },
      U2: { tier: "other", category: "formatting", summary: "Reformats b", confidence: 1 },
    } as const;
    expect(classificationTable(inv, cls)).toBe(
      [
        "U1 [meaningful/business-logic] F1 a.ts · function a() { — Changes a",
        "U2 [other/formatting] F2 b.ts — Reformats b",
      ].join("\n"),
    );
    expect(classificationTable(inv, cls, (t) => t !== "other")).toBe(
      "U1 [meaningful/business-logic] F1 a.ts · function a() { — Changes a",
    );
    // units without a classification are left out
    expect(classificationTable(inv, { U2: cls.U2 })).toBe(
      "U2 [other/formatting] F2 b.ts — Reformats b",
    );
  });

  it("writes the findings, or says the investigation did not run", () => {
    const registry = new ContextRegistry();
    expect(findingsText(null, registry)).toBe("<investigation>\n(not run)\n</investigation>");
    registry.register("src/w.ts", "old", ["a", "b", "c", "d"], 2, 3);
    registry.register("src/w.ts", "new", ["a", "b"], 1, 2);
    const inv: InvestigateCall = {
      findings: [
        {
          question: "Who calls it?",
          answer: "The worker.",
          refs: [
            {
              id: "R1",
              fileId: "X1",
              side: "old",
              from: "2",
              to: "3",
              emphasis: [],
              role: "context",
              label: "",
            },
          ],
          evidence: { level: "observed", sources: [], reasoning: "" },
        },
        {
          question: "Why?",
          answer: "Unknown.",
          refs: [],
          evidence: { level: "uncertain", sources: [], reasoning: "x" },
        },
      ],
      priorBehavior: "",
      entryPoints: ["worker.run"],
      openQuestions: ["Is it idempotent?"],
    };
    expect(get(findingsText(inv, registry), "investigation")).toBe(
      [
        "Prior behavior: (unknown)",
        "",
        "Entry points:\n- worker.run",
        "",
        "Q: Who calls it?\nA: The worker. [observed]\n   refs: X1 2-3",
        "",
        "Q: Why?\nA: Unknown. [uncertain]",
        "",
        "Open questions:\n- Is it idempotent?",
        "",
        "Context files read (citable by X id and line number):\nX1 src/w.ts (base) lines 2-3\nX2 src/w.ts (head) lines 1-2",
      ].join("\n"),
    );
  });

  it("numbers the lines of context windows and stops at the size limit", () => {
    const registry = new ContextRegistry();
    expect(contextWindowsText(registry)).toBe("");
    registry.register("src/a.ts", "new", ["one", "two", "three"], 2, 3);
    registry.register(
      "src/b.ts",
      "old",
      Array.from({ length: 50 }, () => "x".repeat(40)),
      1,
      50,
    );
    const all = contextWindowsText(registry);
    expect(get(all, "context_files")).toContain("X1 src/a.ts (head):\n2 | two\n3 | three");
    expect(all).toContain("X2 src/b.ts (base):");
    // the second window does not fit in 100 characters: only the first is sent
    const small = contextWindowsText(registry, 100);
    expect(small).toContain("X1 src/a.ts");
    expect(small).not.toContain("X2");
  });

  it("lists the concepts in teaching order with their units and relations", () => {
    const concept = (id: string, o: Partial<StructureCall["concepts"][0]> = {}) => ({
      id,
      title: `T${id}`,
      kicker: "",
      thesis: `thesis ${id}`,
      significance: [],
      unitIds: [],
      supportingUnitIds: [],
      relations: [],
      ...o,
    });
    const s: StructureCall = {
      concepts: [
        concept("C1", { unitIds: ["U1", "U2"], supportingUnitIds: ["U5"] }),
        concept("C2", {
          unitIds: ["U3"],
          relations: [
            { kind: "requires", target: "C1", note: "" },
            { kind: "calls", target: "C1", note: "" },
          ],
        }),
      ],
      order: { teachingOrder: ["C2", "C1"], rationale: "", bridges: [] },
    };
    expect(get(conceptsText(s), "concepts")).toBe(
      [
        '1. C2 "TC2" — thesis C2',
        "   units: U3; supporting: -; requires C1, calls C1",
        '2. C1 "TC1" — thesis C1',
        "   units: U1, U2; supporting: U5",
      ].join("\n"),
    );
  });

  it("trims a section's body", () => {
    expect(section("x", "\n  body \n")).toBe("<x>\nbody\n</x>");
  });
});

describe("IdSpace and Scope (stage IR → story)", () => {
  const block = (o: Partial<BlockIR>): BlockIR => ({
    type: "prose",
    text: "",
    refs: [],
    tone: "none",
    diagram: null,
    ...o,
  });
  const diagramIR: DiagramIR = {
    id: "",
    kind: "state",
    title: "States",
    caption: "Ends at {{ref:R1}}",
    nodes: [
      {
        id: "a",
        label: "A",
        sublabel: "first",
        group: "",
        role: "state",
        status: "added",
        conceptId: "C1",
      },
      {
        id: "b",
        label: "B",
        sublabel: "",
        group: "",
        role: "state",
        status: "unchanged",
        conceptId: "",
      },
    ],
    edges: [{ from: "a", to: "b", label: "", status: "added", style: "async" }],
  };

  it("renumbers refs and claims story-wide, one scope per stage", () => {
    const space = new IdSpace();
    const a = space.scope();
    const b = space.scope();
    expect(a.text("{{ref:R1}} {{claim:P1}} {{ref:R1}} {{concept:C1}}")).toBe(
      "{{ref:R1}} {{claim:P1}} {{ref:R1}} {{concept:C1}}",
    );
    // the next stage numbers from 1 again; the story keeps counting
    expect(b.text("{{ref:R1}} {{ref:R2}} {{claim:P1}}")).toBe("{{ref:R2}} {{ref:R3}} {{claim:P2}}");
    expect(a.ref("R1")).toBe("R1");
    expect(b.ref("R2")).toBe("R3");
  });

  it("drops blocks that would show nothing, and maps asides and captions", () => {
    const s = new IdSpace().scope();
    expect(
      s.blocks([
        block({ text: "  " }),
        block({ type: "aside", text: "" }),
        block({ type: "excerpt", refs: [] }),
        block({ type: "diagram", diagram: null }),
        block({ type: "aside", text: "Careful {{ref:R4}}.", tone: "none" }),
        block({ type: "aside", text: "Evidence.", tone: "evidence" }),
        block({ type: "excerpt", refs: ["R4", "R9"], text: "  " }),
        block({ type: "excerpt", refs: ["R9"], text: "See {{claim:P3}}" }),
      ]),
    ).toEqual([
      { type: "aside", tone: "note", text: "Careful {{ref:R1}}." },
      { type: "aside", tone: "evidence", text: "Evidence." },
      { type: "excerpt", refs: ["R1", "R2"] },
      { type: "excerpt", refs: ["R2"], caption: "See {{claim:P1}}" },
    ]);
  });

  it("converts a diagram block, keeping title and caption and dropping empty fields", () => {
    const s = new IdSpace().scope();
    const out = s.block(block({ type: "diagram", diagram: diagramIR }));
    expect(out).toEqual({
      type: "diagram",
      diagram: {
        id: "diagram",
        kind: "state",
        title: "States",
        caption: "Ends at {{ref:R1}}",
        nodes: [
          {
            id: "a",
            label: "A",
            sublabel: "first",
            role: "state",
            status: "added",
            conceptId: "C1",
          },
          { id: "b", label: "B", role: "state", status: "unchanged" },
        ],
        edges: [{ from: "a", to: "b", status: "added", style: "async" }],
      } satisfies DiagramSpec,
    });
  });

  it("converts claims: code sources cite story refs, text sources keep their quote", () => {
    const s = new IdSpace().scope();
    const c: ClaimIR = {
      id: "P2",
      text: "Shown in {{ref:R1}}.",
      evidence: {
        level: "observed",
        sources: [
          { kind: "test", ref: "R1", quote: "" },
          { kind: "code", ref: "R2", quote: "charge(o)" },
          { kind: "pr-description", ref: "pr", quote: "We retry." },
        ],
        reasoning: "",
      },
    };
    expect(s.claimOf(c)).toEqual({
      id: "P1",
      text: "Shown in {{ref:R1}}.",
      evidence: {
        level: "observed",
        sources: [
          { kind: "test", codeRef: "R1" },
          { kind: "code", codeRef: "R2", quote: "charge(o)" },
          { kind: "pr-description", ref: "pr", quote: "We retry." },
        ],
      },
    });
    expect(
      s.claimOf({ ...c, id: "P7", evidence: { ...c.evidence, reasoning: "why" } }).evidence,
    ).toMatchObject({ reasoning: "why" });
  });

  it("converts code refs: diff spans with emphasis, context spans as line numbers", () => {
    const s = new IdSpace().scope();
    const base = { side: "new" as const, role: "primary" as const, label: "", emphasis: [] };
    expect(
      s.codeRef({
        ...base,
        id: "R1",
        fileId: "F2",
        from: "F2.H1.L1",
        to: "",
        emphasis: ["F2.H1.L1"],
      }),
    ).toEqual({
      id: "R1",
      fileId: "F2",
      side: "new",
      span: { from: "F2.H1.L1", to: "F2.H1.L1" },
      role: "primary",
      emphasis: ["F2.H1.L1"],
    });
    expect(
      s.codeRef({
        ...base,
        id: "R2",
        fileId: "X1",
        from: "4",
        to: "9",
        label: "caller",
        emphasis: ["F2.H1.L1"],
      }),
    ).toEqual({
      id: "R2",
      fileId: "X1",
      side: "new",
      span: { contextLines: { start: 4, end: 9 } },
      role: "primary",
      label: "caller",
    });
  });
});

describe("fitStory", () => {
  const fixture = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "..", "..", "fixtures", "data", "retry-idempotency.json"),
      "utf8",
    ),
  ) as { story: ChangeStory };
  const tooLong = (n: number) => `${"Word ".repeat(Math.ceil((n + 10) / 5)).trim()}.`;
  const diagram = (label: string): DiagramSpec => ({
    id: "d",
    kind: "flow",
    nodes: [
      {
        id: "a",
        label,
        sublabel: tooLong(LIMITS.diagramSublabel),
        role: "component",
        status: "unchanged",
      },
      { id: "b", label: "B", role: "component", status: "unchanged" },
    ],
    edges: [],
    groups: [{ id: "g1", label: tooLong(LIMITS.diagramGroupLabel), nodeIds: ["a"] }],
  });

  it("leaves a story within the caps alone", () => {
    const s = structuredClone(fixture.story);
    expect(fitStory(s)).toEqual({});
    expect(s).toEqual(fixture.story);
  });

  it("fits diagrams in before-after blocks and the solution's before/after", () => {
    const s = structuredClone(fixture.story);
    const long = tooLong(LIMITS.diagramLabel);
    s.concepts[0]!.body.push({
      type: "before-after",
      value: { before: diagram(long), after: diagram(long), morph: true },
    });
    s.solution!.beforeAfter = { before: diagram(long), after: diagram("ok"), morph: true };
    const counts = fitStory(s);
    // 3 diagrams with a long label, 4 with a long sublabel and a long group
    expect(counts).toEqual({ label: 3 + 4 * 2 });
    const all = [
      (s.concepts[0]!.body.at(-1) as { value: { before: DiagramSpec; after: DiagramSpec } }).value
        .before,
      s.solution!.beforeAfter.before,
      s.solution!.beforeAfter.after,
    ];
    for (const d of all) {
      for (const n of d.nodes) {
        expect(visibleLength(n.label)).toBeLessThanOrEqual(LIMITS.diagramLabel);
        if (n.sublabel)
          expect(visibleLength(n.sublabel)).toBeLessThanOrEqual(LIMITS.diagramSublabel);
      }
      for (const g of d.groups ?? [])
        expect(visibleLength(g.label)).toBeLessThanOrEqual(LIMITS.diagramGroupLabel);
    }
  });

  it("fits headline, thesis, bridges and notes, and trims emphasis", () => {
    const s = structuredClone(fixture.story);
    s.headline = tooLong(LIMITS.headline);
    const c = s.concepts[0]!;
    c.thesis = tooLong(LIMITS.thesis);
    c.bridge = { learned: tooLong(LIMITS.bridge), next: tooLong(LIMITS.bridge) };
    c.presentation.annotations = [
      { at: c.presentation.annotations![0]!.at, text: tooLong(LIMITS.annotation) },
    ];
    const ref = c.refs.find((r) => !r.fileId.startsWith("X"))!;
    const lines = Array.from({ length: LIMITS.emphasisPerRef + 3 }, (_, i) => `F1.H1.L${i + 1}`);
    ref.emphasis = [...lines];
    expect(fitStory(s)).toEqual({ headline: 1, thesis: 1, bridge: 2, note: 1, emphasis: 1 });
    for (const [text, max] of [
      [s.headline, LIMITS.headline],
      [c.thesis, LIMITS.thesis],
      [c.bridge.learned, LIMITS.bridge],
      [c.bridge.next!, LIMITS.bridge],
      [c.presentation.annotations![0]!.text, LIMITS.annotation],
    ] as const)
      expect(visibleLength(text)).toBeLessThanOrEqual(max);
    // the first lines stay emphasized
    expect(ref.emphasis).toEqual(lines.slice(0, LIMITS.emphasisPerRef));
  });
});

describe("describeViolations", () => {
  const CODES = [
    "UNKNOWN_ID",
    "BAD_REF",
    "COVERAGE",
    "CLASSIFICATION",
    "ORDER",
    "EVIDENCE",
    "TOKEN",
    "DIAGRAM",
  ] as const;
  const v = (code: Violation["code"]): Violation => ({ code, path: "x.y", message: "internal" });

  it("has a reader's sentence for every structural kind, singular and plural", () => {
    const one = describeViolations(CODES.map(v));
    expect(one.map((w) => w.code)).toEqual(CODES.map((c) => `INVALID_${c}`));
    const two = describeViolations(CODES.flatMap((c) => [v(c), v(c)]));
    for (const [i, w] of one.entries()) {
      // a sentence, without the internal path or message
      expect(w.message).toMatch(/^[A-Z].*\.$/);
      expect(w.message).not.toContain("x.y");
      expect(w.message).not.toContain("internal");
      // the plural names the count (ORDER has no count)
      if (CODES[i] !== "ORDER") expect(two[i]!.message).toMatch(/^2 /);
      else expect(two[i]!.message).toBe(w.message);
    }
    expect(describeViolations([v("LENGTH")])).toEqual([]);
  });
});
