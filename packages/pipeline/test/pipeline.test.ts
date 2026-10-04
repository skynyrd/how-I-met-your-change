import { FixtureRepo } from "@himyc/fixtures";
import { buildInventory } from "@himyc/inventory";
import { type FakeHandler, FakeRunner, ModelRouter } from "@himyc/models";
import { type ChangeInventory, ChangeStory, validateStory } from "@himyc/schema";
import { LocalGitSource } from "@himyc/sources";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type AnalyzeInput, analyzeChange, type PipelineEvent, type StageCache } from "../src";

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
      case "structure":
        return {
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
      default:
        throw new Error(`unexpected stage ${call.schemaName}`);
    }
  };
}

function run(
  handler: FakeHandler,
  extra: {
    cache?: StageCache;
    events?: PipelineEvent[];
    allowLarge?: boolean;
    maxRelevantLines?: number;
  } = {},
) {
  const runner = new FakeRunner(handler);
  const router = new ModelRouter(new Map([["fake", runner]]), {
    runner: "fake",
    default: "m",
    roles: { light: "small" },
  });
  return {
    runner,
    result: analyzeChange(input, {
      router,
      ...(extra.cache ? { cache: extra.cache } : {}),
      onEvent: (e) => extra.events?.push(e),
      ...(extra.maxRelevantLines ? { limits: { maxRelevantLines: extra.maxRelevantLines } } : {}),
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

  it("refuses oversized changes unless confirmed", async () => {
    await expect(run(scriptedModel(), { maxRelevantLines: 3 }).result).rejects.toMatchObject({
      code: "CHANGE_TOO_LARGE",
    });
  });
});
