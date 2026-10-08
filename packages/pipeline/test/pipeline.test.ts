import { FixtureRepo } from "@himyc/fixtures";
import { buildInventory } from "@himyc/inventory";
import { type Effort, type FakeHandler, FakeRunner, ModelRouter } from "@himyc/models";
import {
  type ChangeInventory,
  ChangeStory,
  EngineError,
  LIMITS,
  validateStory,
} from "@himyc/schema";
import { LocalGitSource } from "@himyc/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type AnalyzeInput,
  analyzeChange,
  type PipelineEvent,
  type PresentCall,
  QUESTION_SYSTEM,
  type StageCache,
  type StructureCall,
} from "../src";

let repo: FixtureRepo;
let input: AnalyzeInput;

beforeAll(async () => {
  repo = new FixtureRepo();
  repo.commit("Initial payments module", {
    "README.md": "# Shop\n\nA small shop backend.\n",
    "src/payments/service.ts":
      'import { stripe } from "./stripe";\n\nexport async function charge(order: Order) {\n  return stripe.charges.create({ amount: order.total, source: order.card });\n}\n',
    "src/payments/worker.ts":
      'import { charge } from "./service";\n\nexport async function processPayment(order: Order) {\n  for (let i = 0; i < 3; i++) {\n    try {\n      return await charge(order);\n    } catch {}\n  }\n}\n',
    "src/util/format.ts": "export const money = (n:number)=>`$${n}`;\n",
    "pnpm-lock.yaml": "lockfileVersion: 9\n",
  });
  const head = repo.commit(
    "Make payment retries idempotent\n\nRetries could charge a card twice.",
    {
      "src/payments/service.ts":
        'import { stripe } from "./stripe";\nimport { idempotencyKey } from "./keys";\n\nexport async function charge(order: Order) {\n  const key = idempotencyKey(order);\n  return stripe.charges.create({ amount: order.total, source: order.card }, { idempotencyKey: key });\n}\n',
      "src/payments/keys.ts":
        "/** Stable per order, so retries of the same payment share a key. */\nexport function idempotencyKey(order: Order): string {\n  return `order-${order.id}-v1`;\n}\n",
      "src/payments/service.test.ts":
        'import { charge } from "./service";\n\ntest("retries reuse the idempotency key", async () => {\n  await charge(order);\n  await charge(order);\n  expect(stripe.calls[0].key).toBe(stripe.calls[1].key);\n});\n',
      "src/util/format.ts": "export const money = (n: number) => `$${n}`;\n",
      "pnpm-lock.yaml": "lockfileVersion: 9\nleft-pad: 1.3.0\n",
    },
  );
  const raw = await new LocalGitSource().resolve({
    kind: "local-commit",
    repoPath: repo.dir,
    rev: head,
  });
  input = {
    source: raw.source,
    meta: raw.meta,
    repoContext: raw.repoContext,
    inventory: await buildInventory(raw.unifiedDiff),
    reader: raw.files,
  };
});
afterAll(() => repo.dispose());

/** Helpers to find ids in the fixture inventory. */
function ids(inv: ChangeInventory) {
  const file = (suffix: string) => inv.files.find((f) => f.path.endsWith(suffix))!;
  const unit = (suffix: string) => inv.units.find((u) => u.fileId === file(suffix).id)!;
  const lines = (suffix: string, kind: "add" | "del" | "any" = "add") =>
    inv.hunks
      .filter((h) => h.fileId === file(suffix).id)
      .flatMap((h) => h.lines)
      .filter((l) => kind === "any" || l.kind === kind)
      .map((l) => l.id);
  return { file, unit, lines };
}

const diagram = (id: string, nodes: [string, string, string][], edges: [string, string][]) => ({
  id,
  kind: "flow" as const,
  title: "",
  caption: "",
  nodes: nodes.map(([nid, label, conceptId]) => ({
    id: nid,
    label,
    sublabel: "",
    group: "",
    role: "component" as const,
    status: "unchanged" as const,
    conceptId,
  })),
  edges: edges.map(([from, to]) => ({
    from,
    to,
    label: "",
    status: "unchanged" as const,
    style: "sync" as const,
  })),
});

function scriptedModel(
  opts: {
    failPresentFor?: string;
    firstTriageIncomplete?: boolean;
    /** answer tiers that don't match the category */
    wrongTiers?: boolean;
    /** any triage call that lists the formatting unit gets an unusable answer */
    unusableForFormatting?: boolean;
  } = {},
): FakeHandler {
  let triageCalls = 0;
  return (call, attempt) => {
    const { unit, lines, file } = ids(input.inventory);
    const svc = unit("service.ts").id;
    const keys = unit("keys.ts").id;
    const test = unit("service.test.ts").id;
    const fmt = unit("format.ts").id;
    const svcAdds = lines("service.ts");
    switch (call.schemaName) {
      case "triage": {
        const listed = [...call.prompt.matchAll(/^### (U\d+)/gm)].map((m) => m[1]!);
        const first = attempt === 0 && triageCalls++ === 0;
        if (opts.unusableForFormatting && listed.includes(fmt)) return { value: { nope: true } };
        const units = listed.map((id) => ({
          unitId: id,
          tier: (opts.wrongTiers ? "supporting" : id === fmt ? "other" : "meaningful") as
            | "other"
            | "meaningful"
            | "supporting",
          category: (id === fmt
            ? "formatting"
            : id === test
              ? "test-behavioral"
              : "business-logic") as never,
          summary: "changes things",
          confidence: 0.9,
          rationale: id === fmt ? "Whitespace-only reformat of a helper" : "core change",
        }));
        return {
          value: {
            brief: {
              statedProblem: "Retries could charge a card twice.",
              statedIntent: "Make payment retries idempotent",
              quotes: [
                {
                  source: "commit-message",
                  ref: "head",
                  quote: "Retries could charge a card twice.",
                },
              ],
              vocabulary: [
                {
                  term: "idempotency key",
                  meaning: "a key that lets the provider deduplicate requests",
                },
              ],
              repoGist: "A small shop backend.",
            },
            units: opts.firstTriageIncomplete && first ? units.slice(1) : units,
          },
        };
      }
      case "investigate":
        return {
          toolCalls: [
            { name: "read_file", args: { path: "src/payments/worker.ts", side: "head" } },
            { name: "find_symbol", args: { name: "charge", side: "head" } },
          ],
          value: {
            findings: [
              {
                question: "How is charge() reached?",
                answer: "From `processPayment`, which retries up to three times {{ref:R1}}.",
                refs: [
                  {
                    id: "R1",
                    fileId: "X1",
                    side: "new",
                    from: "3",
                    to: "8",
                    emphasis: [],
                    role: "context",
                    label: "retry loop",
                  },
                ],
                evidence: { level: "observed", sources: [], reasoning: "" },
              },
            ],
            priorBehavior: "Each retry created a new charge.",
            entryPoints: ["processPayment in worker.ts"],
            openQuestions: [],
          },
        };
      case "structure": {
        // like a model: only the units the prompt shows (tests may be set aside)
        const shown = call.prompt.includes(`### ${test} `);
        const structure = {
          value: {
            concepts: [
              {
                id: "C1",
                title: "Idempotency keys",
                kicker: "The new idea",
                thesis: "Every charge carries a key derived from its order.",
                significance: ["business-logic"],
                unitIds: [keys, svc],
                supportingUnitIds: [],
                relations: [],
              },
              {
                id: "C2",
                title: "Proving retries are safe",
                kicker: "The test",
                thesis: "A test shows two charges for one order share a key.",
                significance: ["test-behavioral"],
                unitIds: [test],
                supportingUnitIds: [],
                relations: [{ kind: "requires", target: "C1", note: "" }],
              },
            ],
            order: {
              teachingOrder: ["C1", "C2"],
              rationale: "Concept first, then its proof.",
              bridges: [
                {
                  conceptId: "C1",
                  learned: "Charges are keyed per order.",
                  next: "Next: how we know it works.",
                },
                { conceptId: "C2", learned: "The test pins the behavior.", next: "" },
              ],
            },
          },
        };
        if (shown) return structure;
        const v = structure.value;
        return {
          value: {
            concepts: v.concepts.filter((c) => c.id !== "C2"),
            order: {
              ...v.order,
              teachingOrder: ["C1"],
              bridges: [{ conceptId: "C1", learned: "Charges are keyed per order.", next: "" }],
            },
          },
        };
      }
      case "narrative":
        return {
          value: {
            headline:
              "Payment retries now reuse an idempotency key, so a retry can't charge twice.",
            problem: {
              headline: "A retried payment could charge the customer twice.",
              perspective: "end-user",
              affected: "Customers whose payment was retried.",
              evidenceSummary: "well-documented",
              body: [
                {
                  type: "prose",
                  text: "Before, `charge` sent no key {{ref:R1}}. {{claim:P1}}",
                  refs: [],
                  tone: "none",
                  diagram: null,
                },
              ],
              refs: [
                {
                  id: "R1",
                  fileId: file("service.ts").id,
                  side: "old",
                  from: lines("service.ts", "del")[0]!,
                  to: lines("service.ts", "del")[0]!,
                  emphasis: [],
                  role: "primary",
                  label: "old call",
                },
              ],
              claims: [
                {
                  id: "P1",
                  text: "Retries could double-charge.",
                  evidence: {
                    level: "observed",
                    sources: [
                      {
                        kind: "commit-message",
                        ref: "head",
                        quote: "Retries could charge a card twice.",
                      },
                    ],
                    reasoning: "",
                  },
                },
              ],
            },
            solution: {
              headline: "Derive a stable key per order and pass it to Stripe.",
              body: [
                {
                  type: "prose",
                  text: "The key lets Stripe deduplicate retries.",
                  refs: [],
                  tone: "none",
                  diagram: null,
                },
              ],
              refs: [],
              claims: [],
              before: diagram(
                "before",
                [
                  ["w", "Worker", ""],
                  ["s", "Stripe", ""],
                ],
                [["w", "s"]],
              ),
              after: diagram(
                "after",
                [
                  ["w", "Worker", ""],
                  ["k", "Key", "C1"],
                  ["s", "Stripe", ""],
                ],
                [
                  ["w", "k"],
                  ["k", "s"],
                ],
              ),
              whyItWorks: "Stripe returns the original charge for a repeated key.",
            },
          },
        };
      case "present": {
        const cid = /writing step \d+ of \d+: (C\d+)/.exec(call.prompt)![1]!;
        if (cid === opts.failPresentFor) return { value: { nope: true } };
        const target = cid === "C1" ? "service.ts" : "service.test.ts";
        const adds = cid === "C1" ? svcAdds : lines(target);
        return {
          value: {
            conceptId: cid,
            body: [
              {
                type: "prose",
                text: `See {{ref:R1}}. {{claim:P1}}`,
                refs: [],
                tone: "none",
                diagram: null,
              },
              { type: "excerpt", text: "", refs: ["R1"], tone: "none", diagram: null },
            ],
            why: "Because retries happen.",
            refs: [
              {
                id: "R1",
                fileId: file(target).id,
                side: "new",
                from: adds[0]!,
                to: adds[adds.length - 1]!,
                emphasis: [adds[0]!],
                role: "primary",
                label: "the change",
              },
            ],
            layout: "prose-then-excerpt",
            annotations: [{ at: adds[0]!, text: "the key" }],
            tourOrder: [],
            claims: [
              {
                id: "P1",
                text: "It's visible in code.",
                evidence: {
                  level: "inferred",
                  sources: [{ kind: "code", ref: "R1", quote: "" }],
                  reasoning: "The call passes the key.",
                },
              },
            ],
            suggestedQuestions: ["Why not a database transaction?"],
          },
        };
      }
      case "synthesis":
        return {
          value: {
            summary:
              "Keys make retries safe ({{concept:C1}}), and a test proves it ({{concept:C2}}).",
            flow: diagram(
              "flow",
              [
                ["w", "Worker", ""],
                ["k", "Idempotency key", "C1"],
                ["s", "Stripe", ""],
              ],
              [
                ["w", "k"],
                ["k", "s"],
              ],
            ),
            answers: {
              problem: "Retries double-charged.",
              affected: "Customers.",
              solution: "A per-order key.",
              whyItWorks: "Stripe deduplicates by key.",
              keyPieces: [
                { conceptId: "C1", oneLiner: "Keys" },
                { conceptId: "C2", oneLiner: "Test" },
              ],
              connections: "Worker → key → Stripe.",
              otherChanges: "A lockfile and a reformat.",
            },
          },
        };
      case "notes": {
        // a note on the first changed line of each block the step skipped
        const blocks = call.prompt.slice(call.prompt.indexOf("<blocks_without_notes>"));
        const out: { at: string; text: string }[] = [];
        let hunk = "";
        for (const line of blocks.split("\n")) {
          const h = /^@@ (F\d+\.H\d+)\s/.exec(line);
          if (h) hunk = h[1]!;
          // a line of code: not blank, not a comment
          const l = /^(L\d+)\s+[+-] +(?!\/\/|#|\*|\/\*)\S/.exec(line);
          if (l && hunk && !out.some((n) => n.at.startsWith(`${hunk}.`)))
            out.push({ at: `${hunk}.${l[1]}`, text: "Derives the key from the order." });
        }
        return { value: { annotations: out } };
      }
      case "shorten": {
        const json = call.prompt.slice(call.prompt.indexOf("["), call.prompt.lastIndexOf("]") + 1);
        const texts = JSON.parse(json) as { key: string; target: number; text: string }[];
        return {
          value: {
            texts: texts.map((t) => ({ key: t.key, text: shortened(t.text, t.target) })),
          },
        };
      }
      default:
        throw new Error(`unexpected stage ${call.schemaName}`);
    }
  };
}

/** What a model asked to shorten might write: the first words, as one sentence. */
function shortened(text: string, target: number): string {
  let out = "";
  for (const w of text.split(" ")) {
    if (`${out} ${w}.`.trim().length > target) break;
    out = `${out} ${w}`.trim();
  }
  return `${out.replace(/[.,;:]$/, "")}.`;
}

function run(
  handler: FakeHandler,
  extra: {
    cache?: StageCache;
    events?: PipelineEvent[];
    allowLarge?: boolean;
    maxRelevantLines?: number;
    effort?: Effort;
    explainTests?: boolean;
  } = {},
) {
  const runner = new FakeRunner(handler);
  const router = new ModelRouter(new Map([["fake", runner]]), {
    runner: "fake",
    default: "m",
    roles: { light: "small" },
    ...(extra.effort ? { effort: { writing: extra.effort, analysis: extra.effort } } : {}),
  });
  return {
    runner,
    result: analyzeChange(input, {
      router,
      ...(extra.cache ? { cache: extra.cache } : {}),
      onEvent: (e) => extra.events?.push(e),
      ...(extra.maxRelevantLines ? { limits: { maxRelevantLines: extra.maxRelevantLines } } : {}),
      ...(extra.explainTests !== undefined ? { explainTests: extra.explainTests } : {}),
    }),
  };
}

describe("analyzeChange (fake model, real git + inventory)", () => {
  it("produces a complete, valid story", async () => {
    const events: PipelineEvent[] = [];
    const { result, runner } = run(scriptedModel(), { events });
    const { story, bundle } = await result;

    expect(() => ChangeStory.parse(story)).not.toThrow();
    expect(validateStory(story, input.inventory)).toEqual([]);
    expect(story.status).toBe("complete");
    expect(story.headline).toContain("idempotency key");
    expect(story.coverage.unassigned).toEqual([]);
    expect(story.teachingOrder).toEqual(["C1", "C2"]);

    // mechanical changes set aside, with reasons
    expect(story.otherChanges.map((g) => [g.category, g.label])).toEqual([
      ["formatting", "1 formatting change"],
      ["lockfile", "1 dependency lockfile"],
    ]);
    expect(story.otherChanges[1]!.reason).toContain("lockfile");

    // the lockfile never reached the model
    const lock = input.inventory.units.find(
      (u) => input.inventory.files.find((f) => f.id === u.fileId)!.path === "pnpm-lock.yaml",
    )!;
    expect(runner.calls.find((c) => c.schemaName === "triage")!.prompt).not.toContain(
      `### ${lock.id} `,
    );

    // refs were renumbered globally and stay unique
    const refIds = [...(story.storyRefs ?? []), ...story.concepts.flatMap((c) => c.refs)].map(
      (r) => r.id,
    );
    expect(new Set(refIds).size).toBe(refIds.length);

    // investigation read a context file and its window is in the bundle
    expect(story.contextFiles.map((f) => f.path)).toEqual(["src/payments/worker.ts"]);
    expect(bundle.contextWindows[0]!.lines.join("\n")).toContain("processPayment");
    expect(story.investigation!.findings[0]!.answer).toMatch(/\{\{ref:R\d+\}\}/);

    // diff ↔ story links
    expect(Object.values(bundle.unitToConcept).filter((v) => v.conceptId === "C1")).toHaveLength(2);

    // light role used the light model for triage
    expect(runner.calls.find((c) => c.schemaName === "triage")!.model).toBe("small");

    // progress events
    const stages = events
      .filter((e) => e.type === "stage" && e.status === "done")
      .map((e) => (e as { stage: string }).stage);
    expect(stages).toEqual([
      "pretriage",
      "triage",
      "investigate",
      "structure",
      "narrative",
      "present",
      "synthesis",
      "assemble",
    ]);
    expect(events.filter((e) => e.type === "tool")).toHaveLength(2);
    expect(events.filter((e) => e.type === "partial").length).toBeGreaterThanOrEqual(3);
  });

  it("asks for ASD-STE100 Simplified Technical English in every call, and in questions", async () => {
    const { result, runner } = run(scriptedModel());
    await result;
    expect(runner.calls.length).toBeGreaterThan(4);
    for (const c of runner.calls) expect(c.system, c.schemaName).toContain("ASD-STE100");
    expect(QUESTION_SYSTEM).toContain("ASD-STE100");
  });

  it("asks again only for units the sorting answer missed", async () => {
    const { result, runner } = run(scriptedModel({ firstTriageIncomplete: true }));
    const { story } = await result;
    expect(story.status).toBe("complete");
    const triageCalls = runner.calls.filter((c) => c.schemaName === "triage");
    expect(triageCalls).toHaveLength(2);
    // the follow-up lists just the missed unit, no repair of the whole answer
    expect([...triageCalls[1]!.prompt.matchAll(/^### U\d+/gm)]).toHaveLength(1);
    expect(story.warnings.map((w) => w.code)).not.toContain("TRIAGE_INCOMPLETE");
  });

  it("derives the tier from the category instead of rejecting the answer", async () => {
    const { result, runner } = run(scriptedModel({ wrongTiers: true }));
    const { story } = await result;
    expect(runner.calls.filter((c) => c.schemaName === "triage")).toHaveLength(1);
    const fmt = ids(input.inventory).unit("format.ts").id;
    expect(story.classification[fmt]?.tier).toBe("other"); // "formatting" is an other category
    expect(Object.values(story.classification).some((c) => c.tier === "meaningful")).toBe(true);
  });

  it("lists changes it could not sort under Other changes instead of failing", async () => {
    const { result } = run(scriptedModel({ unusableForFormatting: true }));
    const { story } = await result;
    const fmt = ids(input.inventory).unit("format.ts").id;
    expect(story.classification[fmt]).toMatchObject({ tier: "other", category: "other" });
    expect(story.warnings.map((w) => w.code)).toContain("TRIAGE_INCOMPLETE");
    expect(story.otherChanges.some((g) => g.unitIds.includes(fmt))).toBe(true);
    expect(story.concepts.length).toBeGreaterThan(0);
  });

  it("degrades one concept instead of failing the story", async () => {
    const { result } = run(scriptedModel({ failPresentFor: "C2" }));
    const { story } = await result;
    expect(story.status).toBe("partial");
    expect(story.warnings.map((w) => w.code)).toContain("CONCEPT_FAILED");
    const c2 = story.concepts.find((c) => c.id === "C2")!;
    expect(c2.body[0]).toEqual({ type: "prose", text: c2.thesis });
    expect(c2.refs.length).toBeGreaterThan(0);
    expect(validateStory({ ...story, status: "complete" }, input.inventory)).toEqual([]);
  });

  it("serves repeated runs from the stage cache", async () => {
    const store = new Map<string, unknown>();
    const cache: StageCache = {
      get: async (k) => store.get(k),
      set: async (k, v) => void store.set(k, v),
    };
    const first = run(scriptedModel(), { cache });
    await first.result;
    const second = run(
      () => {
        throw new Error("no model calls expected");
      },
      { cache },
    );
    const { story } = await second.result;
    expect(story.status).toBe("complete");
    expect(second.runner.calls).toHaveLength(0);
    expect(story.provenance.stages.every((s) => s.cached)).toBe(true);
    expect(story.contextFiles).toHaveLength(1); // restored from the cached investigation
  });

  it("asks a small follow-up for the blocks a walkthrough skipped, not the whole step", async () => {
    const { lines } = ids(input.inventory);
    const keysLine = lines("keys.ts")[0]!;
    const keysHunk = keysLine.slice(0, keysLine.lastIndexOf("."));
    const { result, runner } = run(scriptedModel());
    const { story } = await result;
    // the step is written once, and its prompt lists every hunk it shows
    const step = runner.calls.filter(
      (c) => c.schemaName === "present" && c.prompt.includes("step 1 of"),
    );
    expect(step).toHaveLength(1);
    expect(step[0]!.prompt).toContain("<step_hunks>");
    expect(step[0]!.prompt).toMatch(
      new RegExp(`1\\. ${keysHunk.replace(".", "\\.")}  src/payments/keys\\.ts`),
    );
    // the follow-up carries the step's notes so far and only the skipped block's code
    const notes = runner.calls.filter((c) => c.schemaName === "notes");
    expect(notes).toHaveLength(1);
    expect(notes[0]!.prompt).toContain(`${lines("service.ts")[0]}: the key`);
    expect(notes[0]!.prompt).toContain(`@@ ${keysHunk} `);
    expect(keysLine).toBeDefined();
    expect(notes[0]!.prompt).not.toContain("src/payments/service.ts");
    expect(notes[0]!.prompt.length).toBeLessThan(step[0]!.prompt.length / 2);
    const c1 = story.concepts.find((c) => c.id === "C1")!;
    // keys.ts starts with a doc comment: its note explains the function, not the comment
    expect(c1.presentation.annotations!.map((a) => a.at)).toEqual([
      lines("service.ts")[0],
      lines("keys.ts")[1],
    ]);
    // C2's single hunk was covered at once: no follow-up for it
    expect(notes[0]!.prompt).toContain('C1 "Idempotency keys"');
    // a follow-up completes a step; it doesn't count as one more
    expect(story.status).toBe("complete");
    expect(runner.calls.filter((c) => c.prompt.includes("output has these problems"))).toEqual([]);
  });

  it("never keeps a note on a comment line, and doesn't ask for comment-only blocks", async () => {
    const base = scriptedModel();
    const { lines } = ids(input.inventory);
    const keysLine = lines("keys.ts")[0]!; // "/** Stable per order … */"
    const handler: FakeHandler = async (call, attempt) => {
      const r = await base(call, attempt);
      if (call.schemaName !== "present" || !call.prompt.includes("keys.ts")) return r;
      const v = r.value as PresentCall;
      return {
        value: { ...v, annotations: [...v.annotations, { at: keysLine, text: "A doc comment." }] },
      };
    };
    const { story } = await run(handler).result;
    const all = story.concepts.flatMap((c) => c.presentation.annotations ?? []);
    expect(all.some((a) => a.at === keysLine)).toBe(false);
    expect(all.some((a) => a.text === "A doc comment.")).toBe(false);
  });

  it("sets tests aside, unsent, when they aren't explained", async () => {
    const testUnit = input.inventory.units.find((u) =>
      input.inventory.files.find((f) => f.id === u.fileId)?.path.endsWith("service.test.ts"),
    )!;
    const { result, runner } = run(scriptedModel(), { explainTests: false });
    const { story } = await result;
    // no model ever reads the test file
    for (const c of runner.calls) expect(c.prompt).not.toContain("service.test.ts");
    expect(story.classification[testUnit.id]).toMatchObject({
      tier: "other",
      category: "test-update",
    });
    const group = story.otherChanges.find((g) => g.unitIds.includes(testUnit.id))!;
    expect(group.reason).toContain("Explain the tests is off");
  });

  it("keeps the step when the follow-up for skipped blocks fails", async () => {
    const base = scriptedModel();
    const handler: FakeHandler = (call, attempt) =>
      call.schemaName === "notes" ? { value: { nope: true } } : base(call, attempt);
    const { result, runner } = run(handler);
    const { story } = await result;
    expect(story.status).toBe("complete");
    expect(story.warnings).toEqual([]);
    // the reader shows the skipped block with its change's summary instead
    expect(story.concepts.find((c) => c.id === "C1")!.presentation.annotations).toHaveLength(1);
    expect(
      runner.calls.filter((c) => c.schemaName === "present" && c.prompt.includes("step 1 of")),
    ).toHaveLength(1);
    expect(runner.calls.filter((c) => c.schemaName === "notes")).toHaveLength(2); // + one repair
  });

  /** Answers with a headline, theses and notes far past the reader's caps. */
  const overLong = (base: FakeHandler, repairs: string[]): FakeHandler => {
    const long = (word: string, n: number) =>
      Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ");
    return async (call, attempt) => {
      const r = await base(call, attempt);
      if (call.prompt.includes("output has these problems")) repairs.push(call.prompt);
      if (call.schemaName === "structure") {
        const v = r.value as StructureCall;
        return {
          value: {
            ...v,
            concepts: v.concepts.map((c) => ({ ...c, thesis: `${long("thesis", 45)}.` })),
          },
        };
      }
      if (call.schemaName === "narrative")
        return {
          value: { ...(r.value as object), headline: long("headline", 30) },
        };
      if (call.schemaName === "present") {
        const v = r.value as PresentCall;
        return {
          value: {
            ...v,
            annotations: v.annotations.map((a) => ({
              ...a,
              text: `This line matters. ${long("note", 50)}`,
            })),
          },
        };
      }
      return r;
    };
  };

  it("shortens over-long text in one small call instead of re-running stages", async () => {
    const repairs: string[] = [];
    const { result, runner } = run(overLong(scriptedModel(), repairs), { effort: "xhigh" });
    const { story } = await result;
    // no stage ran twice for its lengths: one call rewrote them all
    expect(repairs).toEqual([]);
    const shorten = runner.calls.filter((c) => c.schemaName === "shorten");
    expect(shorten).toHaveLength(1);
    expect(shorten[0]!.effort).toBe("low");
    expect(shorten[0]!.prompt).toContain('"target": 110');
    expect(story.status).toBe("complete");
    expect(validateStory(story, input.inventory)).toEqual([]);
    expect(story.headline.length).toBeLessThanOrEqual(110);
    expect(story.headline.endsWith("…")).toBe(false);
    for (const c of story.concepts) {
      expect(c.thesis.length).toBeLessThanOrEqual(160);
      for (const a of c.presentation.annotations ?? [])
        expect(a.text.length).toBeLessThanOrEqual(180);
    }
    const shortened = story.provenance.stages.find((s) => s.name === "assemble:shorten");
    expect(shortened).toMatchObject({ effort: "low", cached: false });
  });

  it("fits what is still too long when shortening returns nothing usable", async () => {
    const base = scriptedModel();
    const handler: FakeHandler = (call, attempt) =>
      call.schemaName === "shorten" ? { value: { texts: [] } } : base(call, attempt);
    const { story } = await run(overLong(handler, [])).result;
    expect(story.status).toBe("complete");
    expect(story.warnings.filter((w) => w.code.startsWith("INVALID_"))).toEqual([]);
    expect(validateStory(story, input.inventory)).toEqual([]);
    expect(story.headline.length).toBeLessThanOrEqual(LIMITS.headline);
    expect(story.headline.endsWith("…")).toBe(true);
    for (const c of story.concepts) {
      expect(c.thesis.length).toBeLessThanOrEqual(LIMITS.thesis);
      for (const a of c.presentation.annotations ?? []) {
        expect(a.text.length).toBeLessThanOrEqual(LIMITS.annotation);
        // the step's own (over-long) notes are fitted; the follow-up's note was short
        if (a.text.startsWith("This line"))
          expect(a.text).toMatch(/^This line matters\. note0 .*…$/);
      }
    }
  });

  it("keeps the story when a follow-up call fails outright", async () => {
    const base = scriptedModel();
    const handler: FakeHandler = (call, attempt) => {
      if (call.schemaName === "notes" || call.schemaName === "shorten")
        throw new EngineError("PROVIDER_FAILED", "Claude Code failed (exit 1)");
      return base(call, attempt);
    };
    const { story } = await run(overLong(handler, [])).result;
    expect(story.status).toBe("complete");
    expect(validateStory(story, input.inventory)).toEqual([]);
    expect(story.headline.length).toBeLessThanOrEqual(LIMITS.headline);
  });

  it("stops at a follow-up call when the reader stops the run", async () => {
    const base = scriptedModel();
    const handler: FakeHandler = (call, attempt) => {
      if (call.schemaName === "notes") throw new EngineError("CANCELLED", "Cancelled");
      return base(call, attempt);
    };
    await expect(run(handler).result).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("tells which model answers each call, as it starts and ends", async () => {
    const events: PipelineEvent[] = [];
    await run(scriptedModel(), { events, effort: "xhigh" }).result;
    const calls = events.flatMap((e) => (e.type === "call" ? [e.call] : []));
    const present = calls.filter((c) => c.call === "present:C1");
    expect(present[0]).toMatchObject({ state: "running", activity: "queued", effort: "xhigh" });
    expect(present.at(-1)).toMatchObject({ state: "done", stage: "present", effort: "xhigh" });
    expect(present.at(-1)!.activity).toBeUndefined();
    // every call that started also ended
    const last = new Map(calls.map((c) => [c.call, c]));
    expect([...last.values()].every((c) => c.state === "done")).toBe(true);
    expect(last.get("synthesis")).toMatchObject({ effort: "high" });
  });

  it("names the call and the model in a failure", async () => {
    const base = scriptedModel();
    const handler: FakeHandler = (call, attempt) => {
      if (call.schemaName === "triage")
        throw new EngineError("PROVIDER_FAILED", "Claude Code took too long to answer", {
          details: { doing: "the model was still thinking" },
        });
      return base(call, attempt);
    };
    const events: PipelineEvent[] = [];
    const err = await run(handler, { events }).result.catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "PROVIDER_FAILED",
      message: "Claude Code took too long to answer",
      details: { call: "Sorting the changes, batch 1", doing: "the model was still thinking" },
    });
    expect((err as EngineError).details).toHaveProperty("model");
    const triage = events.flatMap((e) => (e.type === "call" ? [e.call] : []));
    expect(triage.at(-1)).toMatchObject({ call: "triage:1", state: "failed" });
  });

  it("reasons at the chosen effort where it matters, and caps it for narrow calls", async () => {
    const { result, runner } = run(scriptedModel(), { effort: "xhigh" });
    const { story } = await result;
    const effort = (schema: string) => runner.calls.find((c) => c.schemaName === schema)?.effort;
    expect(effort("structure")).toBe("xhigh");
    expect(effort("narrative")).toBe("xhigh");
    expect(effort("present")).toBe("xhigh");
    expect(effort("synthesis")).toBe("high");
    expect(effort("notes")).toBe("high");
    expect(effort("triage")).toBeUndefined();
    expect(story.provenance.stages.find((s) => s.name === "synthesis")).toMatchObject({
      effort: "high",
    });
    // sorting asks for a reason only where readers see it: units set aside
    const triage = runner.calls.find((c) => c.schemaName === "triage")!;
    expect(triage.prompt).toContain('"" for meaningful and supporting units');
  });

  it("records which stages needed a second full call", async () => {
    const base = scriptedModel();
    let wrong = false;
    const handler: FakeHandler = async (call, attempt) => {
      const r = await base(call, attempt);
      // the first answer of step 2 names the wrong concept: a hard problem
      if (call.schemaName === "present" && call.prompt.includes("step 2 of") && !wrong) {
        wrong = true;
        return { value: { ...(r.value as PresentCall), conceptId: "C9" } };
      }
      return r;
    };
    const { story } = await run(handler).result;
    const stage = (name: string) => story.provenance.stages.find((s) => s.name === name)!;
    expect(stage("present:C2").repaired).toBe(true);
    expect(stage("present:C1").repaired).toBeUndefined();
    expect(stage("present:C1").inputTokens).toBeGreaterThan(0);
  });

  it("says each kind of warning once, in words", async () => {
    const both = scriptedModel({ failPresentFor: "C1" });
    const handler: FakeHandler = (call, attempt) =>
      call.schemaName === "present" ? { value: { nope: true } } : both(call, attempt);
    const { story } = await run(handler).result;
    expect(story.status).toBe("partial");
    const failed = story.warnings.filter((w) => w.code === "CONCEPT_FAILED");
    expect(failed).toHaveLength(1);
    expect(failed[0]!.message).toBe(
      "2 steps could not be written in full (“Idempotency keys”, “Proving retries are safe”); they show their code with a short summary.",
    );
    expect(story.warnings.some((w) => /concepts\.C\d/.test(w.message))).toBe(false);
  });

  it("records the model that answered and the effort, also for cached stages", async () => {
    const served = (m: string) => (m === "small" ? "claude-haiku-4-5-20251001" : "claude-opus-5-5");
    const base = scriptedModel();
    const handler: FakeHandler = async (call, attempt) => ({
      ...(await base(call, attempt)),
      servedModel: served(call.model),
    });
    const store = new Map<string, unknown>();
    const cache: StageCache = {
      get: async (k) => store.get(k),
      set: async (k, v) => void store.set(k, v),
    };
    const events: PipelineEvent[] = [];
    const { story } = await run(handler, { cache, events, effort: "xhigh" }).result;
    const triage = story.provenance.stages.find((s) => s.name.startsWith("triage"))!;
    expect(triage).toMatchObject({ model: "small", servedModel: "claude-haiku-4-5-20251001" });
    expect(triage.effort).toBeUndefined(); // the light role has no effort set
    const present = story.provenance.stages.find((s) => s.name === "present:C1")!;
    expect(present).toMatchObject({ servedModel: "claude-opus-5-5", effort: "xhigh" });
    const progress = events.filter(
      (e): e is Extract<PipelineEvent, { type: "progress" }> => e.type === "progress",
    );
    expect(
      progress.some((e) => e.stage === "triage" && e.model === "claude-haiku-4-5-20251001"),
    ).toBe(true);

    const again = await run(
      () => {
        throw new Error("no model calls expected");
      },
      { cache, effort: "xhigh" },
    ).result;
    const cached = again.story.provenance.stages.find((s) => s.name === "present:C1")!;
    expect(cached).toMatchObject({
      cached: true,
      servedModel: "claude-opus-5-5",
      effort: "xhigh",
    });
  });

  it("refuses oversized changes unless confirmed", async () => {
    await expect(run(scriptedModel(), { maxRelevantLines: 3 }).result).rejects.toMatchObject({
      code: "CHANGE_TOO_LARGE",
    });
  });
});
