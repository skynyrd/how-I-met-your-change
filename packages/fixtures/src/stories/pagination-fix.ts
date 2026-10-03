import type { ChangeStory } from "@himyc/schema";
import { type FixtureStory, StoryKit } from "../story-kit";

/**
 * Reference story #2 — a one-line fix with no stated motivation
 * (Epic 01 "Small bug fix" + the undocumented-evidence path + scale-down).
 */
export async function paginationFix(): Promise<FixtureStory> {
  const P = "src/api/pagination.ts";
  const T = "src/api/pagination.test.ts";
  const kit = await StoryKit.create(
    {
      [P]: `/** Number of pages needed to show \`total\` items, \`perPage\` at a time. */
export function pageCount(total: number, perPage: number): number {
  return Math.floor(total / perPage);
}
`,
      [T]: `import { pageCount } from "./pagination";

test("exact pages", () => {
  expect(pageCount(20, 10)).toBe(2);
});
`,
    },
    {
      [P]: `/** Number of pages needed to show \`total\` items, \`perPage\` at a time. */
export function pageCount(total: number, perPage: number): number {
  return Math.ceil(total / perPage);
}
`,
      [T]: `import { pageCount } from "./pagination";

test("exact pages", () => {
  expect(pageCount(20, 10)).toBe(2);
});

test("a partial last page still counts", () => {
  expect(pageCount(21, 10)).toBe(3);
});
`,
    },
    "Fix page count",
  );

  const story: ChangeStory = {
    schemaVersion: 1,
    id: "fixture-pagination-fix",
    source: { kind: "local-commit", repoPath: "~/code/catalog", rev: kit.headSha.slice(0, 7) },
    meta: {
      title: "Fix page count",
      authors: [{ name: "Ada Lovelace", email: "ada@example.com" }],
      createdAt: "2026-01-01T00:00:01Z",
      baseSha: kit.baseSha,
      headSha: kit.headSha,
      commits: [
        {
          sha: kit.headSha,
          subject: "Fix page count",
          author: { name: "Ada Lovelace", email: "ada@example.com" },
        },
      ],
      linkedIssues: [],
    },
    status: "complete",
    shape: "compact",
    headline: "`pageCount()` now rounds up, so a partly filled last page is no longer dropped.",
    problem: {
      headline: "The last page of results could disappear.",
      perspective: "end-user",
      affected:
        "Anyone browsing a list whose length isn't an exact multiple of the page size. {{claim:P1}}",
      body: [
        {
          type: "prose",
          text: "The change does not state its motivation. Here is what the code suggests: `pageCount()` divided and rounded *down* {{ref:R1}}, so 21 items at 10 per page made 2 pages, and the 21st item had no page to live on.",
        },
      ],
      claims: [
        {
          id: "P1",
          text: "Lists with a partial last page lost their last page.",
          evidence: {
            level: "inferred",
            sources: [{ kind: "code", codeRef: "R1" }],
            reasoning:
              "Math.floor(21 / 10) is 2, but 21 items need 3 pages; the new test asserts exactly this case.",
          },
        },
      ],
      evidenceSummary: "undocumented",
    },
    solution: {
      headline: "Round up instead of down.",
      body: [
        {
          type: "prose",
          text: "A page that is only partly filled is still a page. Rounding the division *up* counts it.",
        },
      ],
      claims: [],
      whyItWorks:
        "`Math.ceil(21 / 10)` is 3, while exact multiples are unaffected: `Math.ceil(20 / 10)` is still 2.",
    },
    concepts: [
      {
        id: "C1",
        kicker: "The fix",
        title: "Rounding up",
        thesis:
          "One character of intent: `floor` becomes `ceil`, and a test pins the partial-page case.",
        significance: ["business-logic", "test-behavioral"],
        body: [
          {
            type: "prose",
            text: "Compare the two versions {{ref:R1}} {{ref:R2}}. Only the rounding changed.",
          },
          {
            type: "prose",
            text: "The new test uses 21 items {{ref:R3}} — the smallest case where the old code was wrong.",
          },
        ],
        why: "Rounding up is the standard way to count containers for items; rounding down silently drops the remainder.",
        refs: [
          kit.ref("R1", P, "return Math.floor", "return Math.floor", {
            side: "old",
            label: "before",
          }),
          kit.ref("R2", P, "return Math.ceil", "return Math.ceil", { label: "after" }),
          kit.ref("R3", T, 'test("a partial last page', "});", {
            role: "test",
            label: "the new test",
          }),
        ],
        unitIds: [...kit.units(P), ...kit.units(T)],
        supportingUnitIds: [],
        relations: [],
        presentation: { layout: "before-after-code", dimUnrelated: true },
        bridge: { learned: "Partial pages are counted now, and a test keeps it that way." },
        claims: [],
        suggestedQuestions: ["Could perPage be zero here?"],
      },
    ],
    teachingOrder: ["C1"],
    synthesis: {
      summary:
        "A rounding bug dropped the last, partly filled page of a list; `pageCount()` now rounds up {{concept:C1}}, and a test covers the partial page.",
      flow: {
        id: "flow",
        kind: "flow",
        nodes: [
          { id: "list", label: "21 items", role: "data", status: "unchanged" },
          {
            id: "count",
            label: "pageCount()",
            role: "component",
            status: "changed",
            conceptId: "C1",
          },
          { id: "pages", label: "3 pages", role: "data", status: "changed" },
        ],
        edges: [
          { from: "list", to: "count" },
          { from: "count", to: "pages", label: "rounds up" },
        ],
      },
      answers: {
        problem:
          "Lists whose length wasn't a multiple of the page size lost their last page (inferred; the commit doesn't say).",
        affected: "People browsing paginated lists.",
        solution: "Round the page count up instead of down.",
        whyItWorks:
          "Rounding up counts the partly filled last page; exact multiples are unaffected.",
        keyPieces: [{ conceptId: "C1", oneLiner: "floor → ceil, plus a partial-page test" }],
        connections:
          "The page count feeds the page links; with one more page, the last items are reachable again.",
        otherChanges: "Nothing else changed.",
      },
    },
    otherChanges: [],
    classification: kit.classify([
      [
        [P],
        {
          tier: "meaningful",
          category: "business-logic",
          summary: "Rounds the page count up",
          confidence: 0.95,
        },
      ],
      [
        [T],
        {
          tier: "meaningful",
          category: "test-behavioral",
          summary: "Tests a partial last page",
          confidence: 0.9,
        },
      ],
    ]),
    contextFiles: [],
    coverage: { totalUnits: 0, meaningful: 0, supporting: 0, other: 0, unassigned: [] },
    provenance: {
      pipelineVersion: "fixture",
      generatedAt: "2026-10-03T00:00:00Z",
      stages: [{ name: "hand-written", runner: "human", model: "—", durationMs: 0, cached: false }],
    },
    warnings: [],
  };
  story.coverage = {
    totalUnits: kit.inventory.units.length,
    meaningful: kit.inventory.units.length,
    supporting: 0,
    other: 0,
    unassigned: [],
  };
  const bundle = kit.bundle(story, []);
  kit.dispose();
  return {
    name: "pagination-fix",
    description: "A one-line fix with no stated motivation (scale-down path)",
    story,
    bundle,
  };
}
