// Prompt linting (Epic 07): every field a prompt names exists in the schema
// the model answers with, and every part of the input a prompt points at
// (<sections>, input fields) is in the input the pipeline actually sends.
//
// A "field reference" is what a prompt uses to name a field or a value:
//   - a quoted word:            "brief", "tested-by", "sync"
//   - a camelCase word:         statedProblem, supportingUnitIds, whyItWorks
//   - a list item's leading key: "- priorBehavior:", "1. \"concepts\":", "- layout —"
// (`code spans` are examples of the reader's code, not fields, and are skipped.)
import type { FakeCall } from "@himyc/models";
import { toJsonSchema } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  ClassifyCall,
  InvestigateCall,
  NarrativeCall,
  NotesCall,
  prompts as P,
  type PresentCall,
  PresentCall as PresentSchema,
  ShortenCall,
  type StructureCall,
  StructureCall as StructureSchema,
  SynthesisCall,
  TriageCall,
} from "../src";
import {
  type CatalogChange,
  catalogChange,
  loadCassette,
  replay,
  runStory,
} from "./golden/catalog-change";

/** Every property name and every enum/const value anywhere in a schema. */
function namesIn(schema: z.ZodType): Set<string> {
  const out = new Set<string>();
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    if (o.properties && typeof o.properties === "object")
      for (const k of Object.keys(o.properties)) out.add(k);
    if (Array.isArray(o.enum)) for (const v of o.enum) if (typeof v === "string") out.add(v);
    if (typeof o.const === "string") out.add(o.const);
    for (const v of Object.values(o)) walk(v);
  };
  walk(toJsonSchema(schema));
  return out;
}

function fieldRefs(prompt: string, opts: { quoted?: boolean } = {}): string[] {
  const t = prompt.replace(/`[^`\n]*`/g, " ");
  const out = new Set<string>();
  if (opts.quoted !== false) for (const m of t.matchAll(/"([a-z][a-zA-Z-]*)"/g)) out.add(m[1]!);
  for (const m of t.matchAll(/\b([a-z]+[A-Z][a-zA-Z]*)\b/g)) out.add(m[1]!);
  for (const m of t.matchAll(/^\s*(?:-|\d+\.)\s+"?([a-z][a-zA-Z-]*)"?\s*(?::|—|\/|\()/gm))
    out.add(m[1]!);
  return [...out].sort();
}

/** Field references a prompt makes that its schema does not have. */
function unknownRefs(prompt: string, schema: z.ZodType, allowed: string[] = []): string[] {
  const names = namesIn(schema);
  return fieldRefs(prompt).filter((r) => !names.has(r) && !allowed.includes(r));
}

/** Example values the prompts quote on purpose (not fields). */
const EXAMPLES = [
  // DIAGRAMS: example application names for "group"
  "menu-app",
  "restaurant-service",
  "payments-lib",
  // TRIAGE: the value of a brief quote's "ref" for the PR description
  "pr",
];

/** Each stage's task prompt, the schema it is answered with, and the input fields it names. */
const STAGES: {
  schemaName: string;
  task: string;
  schema: z.ZodType;
  inputFields?: string[];
}[] = [
  { schemaName: "triage", task: P.TRIAGE, schema: TriageCall, inputFields: ["signals"] },
  { schemaName: "investigate", task: P.INVESTIGATE, schema: InvestigateCall },
  { schemaName: "structure", task: P.STRUCTURE, schema: StructureSchema },
  { schemaName: "narrative", task: P.NARRATIVE, schema: NarrativeCall },
  { schemaName: "present", task: P.PRESENT, schema: PresentSchema },
  { schemaName: "synthesis", task: P.SYNTHESIS, schema: SynthesisCall },
  { schemaName: "notes", task: P.NOTES, schema: NotesCall },
  { schemaName: "shorten", task: P.SHORTEN, schema: ShortenCall, inputFields: ["max", "target"] },
];

// One run that reaches every stage and both follow-ups, to see the real inputs.
let change: CatalogChange;
let calls: FakeCall[];
beforeAll(async () => {
  change = await catalogChange();
  const cassette = loadCassette();
  const { runner, result } = runStory(
    change.input,
    replay(cassette, (key) => {
      if (key === "structure") {
        // a thesis past the reader's cap starts the shorten follow-up
        const r = structuredClone(cassette.structure!);
        (r.value as StructureCall).concepts[0]!.thesis = "Rounds up. ".repeat(30).trim();
        return r;
      }
      if (key === "present:C1") {
        // a step without notes starts the notes follow-up
        const r = structuredClone(cassette["present:C1"]!);
        (r.value as PresentCall).annotations = [];
        return r;
      }
      if (key === "notes") return { value: { annotations: [{ at: "F3.H1.L4", text: "Guard." }] } };
      if (key === "shorten") return { value: { texts: [{ key: "T1", text: "Rounds up." }] } };
      return undefined;
    }),
  );
  await result;
  calls = runner.calls;
});
afterAll(() => change.dispose());

const callsOf = (schemaName: string) => calls.filter((c) => c.schemaName === schemaName);

describe("prompt linting", () => {
  it("finds the references it is meant to find (self-test)", () => {
    expect(
      fieldRefs('1. "brief": text\n- statedMood / `notAField`: x\n- layout — y\nuse unitIds'),
    ).toEqual(["brief", "layout", "statedMood", "unitIds"]);
    expect(unknownRefs("- statedMood: how the author felt", TriageCall)).toEqual(["statedMood"]);
    expect(unknownRefs('"tier" is one of "meaningful", "fancy"', TriageCall)).toEqual(["fancy"]);
  });

  it.each(STAGES)(
    "$schemaName names only fields of its schema",
    ({ task, schema, inputFields }) => {
      expect(unknownRefs(task, schema, [...EXAMPLES, ...(inputFields ?? [])])).toEqual([]);
    },
  );

  it("the classify-only prompt (triage without the brief) names only fields of its schema", () => {
    const classify = P.TRIAGE.replace(/1\. "brief"[\s\S]*?2\. /, "");
    expect(classify).not.toContain('"brief"');
    expect(unknownRefs(classify, ClassifyCall, [...EXAMPLES, "signals"])).toEqual([]);
  });

  it("the shared preamble and voice name only fields some stage has", () => {
    const all = new Set(STAGES.flatMap((s) => [...namesIn(s.schema)]));
    // quoted words there are English ("will", "the") — only keys and camelCase count
    for (const text of [P.PREAMBLE, P.VOICE, P.STE, P.TIERS, P.DIAGRAMS])
      expect(fieldRefs(text, { quoted: false }).filter((r) => !all.has(r))).toEqual([]);
  });

  it("every stage of the run is asked with its own task prompt", () => {
    for (const s of STAGES) {
      const cs = callsOf(s.schemaName);
      expect(cs.length, s.schemaName).toBeGreaterThan(0);
      for (const c of cs) expect(c.prompt.startsWith(s.task), s.schemaName).toBe(true);
    }
    expect(new Set(calls.map((c) => c.schemaName))).toEqual(
      new Set(STAGES.map((s) => s.schemaName)),
    );
  });

  it("the input fields a prompt names are in the input it is sent", () => {
    // triage: the "signals" line of a unit
    const triage = callsOf("triage")[0]!.prompt.slice(P.TRIAGE.length);
    expect(triage).toMatch(/^signals: /m);
    // shorten: each item's "max" and "target"
    const shorten = callsOf("shorten")[0]!.prompt.slice(P.SHORTEN.length);
    const json = shorten.slice(shorten.indexOf("["), shorten.lastIndexOf("]") + 1);
    const items = JSON.parse(json) as Record<string, unknown>[];
    expect(items.length).toBeGreaterThan(0);
    for (const it of items)
      expect(Object.keys(it).sort()).toEqual(["key", "max", "target", "text"]);
  });

  it.each(STAGES)("$schemaName points only at <sections> its input has", ({ schemaName, task }) => {
    const sections = [...task.matchAll(/<([a-z_]+)>/g)].map((m) => m[1]!);
    for (const c of callsOf(schemaName)) {
      const input = c.prompt.slice(task.length);
      for (const name of sections) {
        expect(input, `${schemaName} <${name}>`).toContain(`<${name}>`);
        expect(input, `${schemaName} </${name}>`).toContain(`</${name}>`);
      }
    }
  });
});
