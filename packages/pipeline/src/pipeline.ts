import { createHash } from "node:crypto";
import { batchUnits, isHardMechanical, packUnits } from "@himyc/inventory";
import type {
  ModelRouter,
  Profile,
  Role,
  ToolBudget,
  ToolCallRecord,
  ToolDef,
} from "@himyc/models";
import {
  type ChangeInventory,
  type ChangeMeta,
  type ChangeStory,
  type ChangeUnit,
  type Concept,
  type DiffBundle,
  EngineError,
  isEngineError,
  LIMITS,
  OTHER_CATEGORIES,
  type OtherCategory,
  type OtherChangeGroup,
  quoteCorpus,
  SIGNIFICANCE_CATEGORIES,
  type SourceRef,
  STORY_SCHEMA_VERSION,
  type StageRecord,
  type UnitClassification,
  validateStory,
} from "@himyc/schema";
import type { z } from "zod";
import { blockTexts, Checker } from "./checks";
import {
  changeHeader,
  classificationTable,
  conceptsText,
  contextWindowsText,
  findingsText,
  type RepoContextLike,
  repoGist,
  section,
} from "./context";
import { IdSpace } from "./convert";
import { collapseWarnings, describeViolations, fitStory } from "./fit";
import { type ProgressEvent, ProgressTracker } from "./progress";
import * as P from "./prompts";
import { ContextRegistry, type RepoReader, repoTools } from "./repo-tools";
import {
  ClassifyCall,
  InvestigateCall,
  NarrativeCall,
  PresentCall,
  StructureCall,
  SynthesisCall,
  TriageCall,
} from "./schemas";
import { printedHunks, stepHunks, stepHunksText, walkthroughAdvice } from "./walkthrough";

export const PIPELINE_VERSION = `1.${P.PROMPT_VERSION}`;

export type StageId =
  | "pretriage"
  | "triage"
  | "investigate"
  | "structure"
  | "narrative"
  | "present"
  | "synthesis"
  | "assemble";

export type PipelineEvent =
  | {
      type: "stage";
      stage: StageId;
      status: "start" | "done" | "skipped" | "failed";
      detail?: string;
    }
  | { type: "tool"; stage: StageId; call: ToolCallRecord }
  | { type: "partial"; story: ChangeStory }
  | ProgressEvent
  | { type: "warning"; code: string; message: string };

export interface StageCache {
  get(key: string): Promise<unknown | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export interface AnalyzeInput {
  source: SourceRef;
  meta: ChangeMeta;
  repoContext: RepoContextLike;
  inventory: ChangeInventory;
  reader: RepoReader;
  warnings?: { code: string; message: string }[];
}

export interface AnalyzeOptions {
  router: ModelRouter;
  investigation?: { enabled: boolean; budget: ToolBudget };
  signal?: AbortSignal;
  onEvent?: (e: PipelineEvent) => void;
  /** Proceed even above the size limit (the user confirmed). */
  allowLarge?: boolean;
  cache?: StageCache;
  limits?: Partial<typeof DEFAULT_LIMITS>;
}

export const DEFAULT_LIMITS = {
  maxRelevantLines: 8000,
  triageBudgetTokens: 45_000,
  maxUnitsPerTriageBatch: 40,
  investigateBudgetTokens: 35_000,
  structureBudgetTokens: 70_000,
  narrativeBudgetTokens: 40_000,
  presentBudgetTokens: 40_000,
  minLinesForInvestigation: 10,
};

export const DEFAULT_INVESTIGATION: { enabled: boolean; budget: ToolBudget } = {
  enabled: true,
  budget: { maxCalls: 25, maxBytes: 400_000 },
};

/** Warnings that mean a part of the story could not be written ("partial"). */
const UNWRITTEN = new Set(["NARRATIVE_FAILED", "CONCEPT_FAILED", "SYNTHESIS_FAILED"]);

const MEANINGFUL = new Set<string>(SIGNIFICANCE_CATEGORIES.slice(0, 11));
const SUPPORTING = new Set<string>(SIGNIFICANCE_CATEGORIES.slice(11));
const OTHER = new Set<string>(OTHER_CATEGORIES);

export interface AnalyzeResult {
  story: ChangeStory;
  bundle: DiffBundle;
}

/**
 * Stable story id: the same change analysed with the same model profile maps
 * to the same id, so the engine knows it before the analysis starts.
 */
export function storyIdFor(
  source: SourceRef,
  meta: Pick<ChangeMeta, "baseSha" | "headSha">,
  profile: Pick<Profile, "runner" | "default" | "roles" | "effort">,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        source,
        meta.baseSha,
        meta.headSha,
        profile.runner,
        profile.default,
        profile.roles,
        // only when set, so ids of stories made without an effort stay the same
        ...(profile.effort && Object.keys(profile.effort).length ? [profile.effort] : []),
      ]),
    )
    .digest("hex")
    .slice(0, 16);
}

/** The product-level API from the brief: change → story (Epic 07). */
export async function analyzeChange(
  input: AnalyzeInput,
  opts: AnalyzeOptions,
): Promise<AnalyzeResult> {
  return new StoryRun(input, opts).run();
}

class StoryRun {
  private readonly limits: typeof DEFAULT_LIMITS;
  private readonly registry = new ContextRegistry("investigation");
  private readonly checker: Checker;
  private readonly classification: Record<string, UnitClassification> = {};
  private readonly otherReasons = new Map<string, string>();
  private readonly stages: StageRecord[] = [];
  private readonly warnings: { code: string; message: string }[];
  private readonly investigation: { enabled: boolean; budget: ToolBudget };
  private brief: TriageCall["brief"] | null = null;
  private findings: InvestigateCall | null = null;
  private structure: StructureCall | null = null;
  private narrative: NarrativeCall | null = null;
  private readonly presented = new Map<string, PresentCall>();
  private synthesis: SynthesisCall | null = null;
  private toolBytes = 0;
  private readonly units: Map<string, ChangeUnit>;

  constructor(
    private readonly input: AnalyzeInput,
    private readonly opts: AnalyzeOptions,
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.investigation = opts.investigation ?? DEFAULT_INVESTIGATION;
    this.checker = new Checker(input.inventory, this.registry, quoteCorpus({ meta: input.meta }));
    this.warnings = [...(input.warnings ?? [])];
    this.units = new Map(input.inventory.units.map((u) => [u.id, u]));
    const files = new Map(input.inventory.files.map((f) => [f.id, f.path]));
    this.progress = new ProgressTracker((e) => this.event(e), {
      unitPath: (id) => files.get(this.units.get(id)?.fileId ?? ""),
      conceptTitle: (id) => this.structure?.concepts.find((c) => c.id === id)?.title,
    });
  }

  private readonly progress: ProgressTracker;

  async run(): Promise<AnalyzeResult> {
    this.pretriage();
    await this.triage();
    this.emitPartial();
    await this.investigate();
    await this.structureStage();
    this.emitPartial();
    await this.narrativeStage();
    this.emitPartial();
    await this.presentStage();
    await this.synthesisStage();
    this.event({ type: "stage", stage: "assemble", status: "start" });
    const result = this.assemble("final");
    this.event({ type: "stage", stage: "assemble", status: "done" });
    return result;
  }

  // ── S0 deterministic pre-triage ─────────────────────────────────

  private pretriage() {
    this.event({ type: "stage", stage: "pretriage", status: "start" });
    const files = new Map(this.input.inventory.files.map((f) => [f.id, f]));
    for (const u of this.input.inventory.units) {
      if (!isHardMechanical(u) && u.lineIds.length > 0) continue;
      const file = files.get(u.fileId)!;
      const [category, reason] = mechanicalCategory(u, file.status);
      this.classification[u.id] = { tier: "other", category, summary: reason, confidence: 1 };
      this.otherReasons.set(u.id, reason);
    }
    const relevant = this.candidates();
    const lines = relevant.reduce((a, u) => a + u.lineIds.length, 0);
    this.event({
      type: "stage",
      stage: "pretriage",
      status: "done",
      detail: `${plural(this.input.inventory.units.length - relevant.length, "mechanical change")} set aside; ${plural(relevant.length, "change")} to read`,
    });
    if (lines > this.limits.maxRelevantLines && !this.opts.allowLarge)
      throw new EngineError(
        "CHANGE_TOO_LARGE",
        `This change has ${lines} story-relevant changed lines`,
        {
          hint: `Stories work best below ${this.limits.maxRelevantLines} lines. Analyze a smaller range of commits, or confirm to continue anyway.`,
          details: { lines, units: relevant.length },
        },
      );
  }

  private candidates(): ChangeUnit[] {
    return this.input.inventory.units.filter((u) => !this.classification[u.id]);
  }

  // ── S1+S2 triage (classify + brief) ─────────────────────────────

  private async triage() {
    const ids = this.candidates().map((u) => u.id);
    const fmt = { context: 2, maxLines: 60 };
    // small batches: long answers from a fast model tend to skip units and
    // take minutes; small ones run two at a time and fail independently
    const batches = (
      ids.length
        ? batchUnits(this.input.inventory, ids, this.limits.triageBudgetTokens, fmt)
        : [[] as string[]]
    ).flatMap((b) => chunk(b, this.limits.maxUnitsPerTriageBatch));
    this.event({
      type: "stage",
      stage: "triage",
      status: "start",
      detail: plural(ids.length, "change"),
    });
    this.progress.total("triage", ids.length);
    const header = `${changeHeader(this.input.source, this.input.meta)}\n\n${repoGist(this.input.repoContext)}`;
    const unitsText = (batch: string[]) =>
      section(
        "change_units",
        batch.length
          ? packUnits(this.input.inventory, batch, Number.POSITIVE_INFINITY, fmt).text
          : "(none)",
      );
    const classifyPrompt = P.TRIAGE.replace(/1\. "brief"[\s\S]*?2\. /, "");

    // The category decides the tier, so a mismatched tier is corrected rather
    // than sent back; unknown or repeated units are dropped; missing units get
    // a follow-up call of their own. Only unparseable answers are repaired.
    const normalize = (batch: string[], units: TriageCall["units"]) => {
      const want = new Set(batch);
      const seen = new Map<string, TriageCall["units"][number]>();
      for (const u of units) {
        if (!want.has(u.unitId) || seen.has(u.unitId)) continue;
        const tier = MEANINGFUL.has(u.category)
          ? "meaningful"
          : SUPPORTING.has(u.category)
            ? "supporting"
            : "other";
        seen.set(u.unitId, { ...u, tier });
      }
      return { units: [...seen.values()], missing: batch.filter((id) => !seen.has(id)) };
    };

    let n = 0;
    const unclassified: string[] = [];
    const classify = async (
      batch: string[],
      withBrief: boolean,
      depth: number,
    ): Promise<TriageCall["units"]> => {
      if (!batch.length && !withBrief) return [];
      const name = `triage:${++n}`;
      let units: TriageCall["units"];
      try {
        if (withBrief) {
          const out = await this.call(
            name,
            "light",
            TriageCall,
            P.TRIAGE,
            `${header}\n\n${unitsText(batch)}`,
            (v) => this.checker.quotes(v.brief.quotes, "brief.quotes"),
          );
          this.brief = out.brief;
          units = out.units;
        } else {
          units = (
            await this.call(
              name,
              "light",
              ClassifyCall,
              classifyPrompt,
              `${header}\n\n${unitsText(batch)}`,
              () => [],
            )
          ).units;
        }
      } catch (e) {
        if (!isEngineError(e, "MODEL_OUTPUT_INVALID")) throw e;
        if (batch.length > 1 && depth < 6) {
          // split the batch and try the halves on their own
          const half = Math.ceil(batch.length / 2);
          const [a, b] = await Promise.all([
            classify(batch.slice(0, half), withBrief, depth + 1),
            classify(batch.slice(half), false, depth + 1),
          ]);
          return [...a, ...b];
        }
        unclassified.push(...batch);
        return [];
      }
      const { units: ok, missing } = normalize(batch, units);
      if (missing.length && depth < 3)
        return [...ok, ...(await classify(missing, false, depth + 1))];
      unclassified.push(...missing);
      return ok;
    };

    const [first, ...rest] = batches;
    const results = await Promise.all([
      classify(first!, true, 0),
      ...rest.map((b) => classify(b, false, 0)),
    ]);
    this.brief ??= {
      statedProblem: "",
      statedIntent: "",
      quotes: [],
      vocabulary: [],
      repoGist: "",
    };
    const all = results.flat();
    for (const u of all) {
      this.classification[u.unitId] = {
        tier: u.tier,
        category: u.category,
        summary: u.summary,
        confidence: Math.min(1, Math.max(0, u.confidence)),
      };
      if (u.tier === "other") this.otherReasons.set(u.unitId, u.rationale || u.summary);
    }
    // never hidden: what could not be classified is listed, with the reason
    for (const id of unclassified) {
      if (this.classification[id]) continue;
      this.classification[id] = {
        tier: "other",
        category: "other",
        summary: "Not classified",
        confidence: 0,
      };
      this.otherReasons.set(
        id,
        "Could not be classified automatically (the model's answer was unusable); check it in the diff.",
      );
    }
    if (unclassified.length)
      this.warn(
        "TRIAGE_INCOMPLETE",
        `${plural(unclassified.length, "change")} could not be classified and ${unclassified.length === 1 ? "is" : "are"} listed under Other changes.`,
      );
    const counts = countTiers(this.classification);
    this.event({
      type: "stage",
      stage: "triage",
      status: "done",
      detail: `${counts.meaningful} meaningful, ${counts.supporting} supporting, ${counts.other} other`,
    });
  }

  private unitsOf(tiers: string[]): string[] {
    return this.input.inventory.units
      .filter((u) => tiers.includes(this.classification[u.id]?.tier ?? ""))
      .map((u) => u.id);
  }

  private briefText(): string {
    if (!this.brief) return "";
    const b = this.brief;
    return section(
      "brief",
      [
        `Stated problem: ${b.statedProblem || "(not stated)"}`,
        `Stated intent: ${b.statedIntent || "(not stated)"}`,
        b.quotes.length
          ? `Quotes:\n${b.quotes.map((q) => `- [${q.source} ${q.ref}] "${q.quote}"`).join("\n")}`
          : "",
        b.vocabulary.length
          ? `Vocabulary:\n${b.vocabulary.map((v) => `- ${v.term}: ${v.meaning}`).join("\n")}`
          : "",
        `Repository: ${b.repoGist}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  // ── S2b investigation (Q8) ───────────────────────────────────────

  private async investigate() {
    const meaningful = this.unitsOf(["meaningful"]);
    const lines = meaningful.reduce((a, id) => a + (this.units.get(id)?.lineIds.length ?? 0), 0);
    if (
      !this.investigation.enabled ||
      meaningful.length === 0 ||
      lines < this.limits.minLinesForInvestigation
    ) {
      this.event({
        type: "stage",
        stage: "investigate",
        status: "skipped",
        detail: !this.investigation.enabled ? "disabled" : "small change",
      });
      return;
    }
    this.event({ type: "stage", stage: "investigate", status: "start" });
    const units = packUnits(
      this.input.inventory,
      [...meaningful, ...this.unitsOf(["supporting"])],
      this.limits.investigateBudgetTokens,
      {
        context: 3,
        maxLines: 80,
      },
    );
    const user = [
      changeHeader(this.input.source, this.input.meta),
      this.briefText(),
      section("changed_code", units.text),
      `Tool budget: at most ${this.investigation.budget.maxCalls} tool calls.`,
    ].join("\n\n");
    try {
      this.findings = await this.call(
        "investigate",
        "analysis",
        InvestigateCall,
        P.INVESTIGATE,
        user,
        (v) => v.findings.flatMap((f, i) => this.checker.refs(f.refs, `findings[${i}]`)),
        {
          tools: repoTools(this.input.reader, this.registry),
          advise: (v) =>
            v.findings.flatMap((f, i) => this.checker.refAdvice(f.refs, `findings[${i}]`)),
        },
      );
      this.event({
        type: "stage",
        stage: "investigate",
        status: "done",
        detail: plural(this.findings.findings.length, "finding"),
      });
    } catch (e) {
      if (!isEngineError(e, "MODEL_OUTPUT_INVALID")) throw e;
      this.warn(
        "INVESTIGATION_FAILED",
        "The repository investigation did not produce usable findings; the story uses the diff only.",
      );
      this.event({ type: "stage", stage: "investigate", status: "failed" });
    }
  }

  // ── S3+S6 structure (concepts + teaching order) ─────────────────

  private async structureStage() {
    const meaningful = this.unitsOf(["meaningful"]);
    if (meaningful.length === 0) {
      this.structure = { concepts: [], order: { teachingOrder: [], rationale: "", bridges: [] } };
      this.event({
        type: "stage",
        stage: "structure",
        status: "skipped",
        detail: "nothing meaningful changed",
      });
      return;
    }
    this.event({ type: "stage", stage: "structure", status: "start" });
    const pool = this.unitsOf(["meaningful", "supporting"]);
    const user = [
      section(
        "change",
        `${this.input.meta.title}\n\n${(this.input.meta.description ?? "").slice(0, 3000)}`,
      ),
      this.briefText(),
      section(
        "classification",
        classificationTable(this.input.inventory, this.classification, (t) => t !== "other"),
      ),
      section(
        "code",
        packUnits(this.input.inventory, pool, this.limits.structureBudgetTokens, {
          context: 3,
          maxLines: 120,
        }).text,
      ),
      findingsText(this.findings, this.registry),
    ].join("\n\n");

    const meaningfulSet = new Set(meaningful);
    const attachable = new Set<string>();
    for (const u of this.input.inventory.units)
      if (!isHardMechanical(u) && u.lineIds.length) attachable.add(u.id);

    this.structure = await this.call(
      "structure",
      "analysis",
      StructureCall,
      P.STRUCTURE,
      user,
      (v) => {
        const out: string[] = [];
        const ids = new Set(v.concepts.map((c) => c.id));
        const placed = new Map<string, string>();
        for (const c of v.concepts) {
          if (!/^C\d+$/.test(c.id)) out.push(`concept id "${c.id}" must look like C1, C2…`);
          for (const u of c.unitIds) {
            if (!meaningfulSet.has(u))
              out.push(
                `${c.id}.unitIds: ${u} is not a meaningful unit (attach it as supporting instead)`,
              );
            if (placed.has(u)) out.push(`${u} is the subject of both ${placed.get(u)} and ${c.id}`);
            placed.set(u, c.id);
          }
          for (const u of c.supportingUnitIds) {
            if (!attachable.has(u)) out.push(`${c.id}.supportingUnitIds: ${u} cannot be attached`);
            if (placed.has(u)) out.push(`${u} is used by both ${placed.get(u)} and ${c.id}`);
            placed.set(u, c.id);
          }
          for (const r of c.relations)
            if (!ids.has(r.target)) out.push(`${c.id} relates to unknown concept ${r.target}`);
        }
        const missing = meaningful.filter((u) => !v.concepts.some((c) => c.unitIds.includes(u)));
        if (missing.length) out.push(`meaningful units not in any concept: ${missing.join(", ")}`);
        const order = v.order.teachingOrder;
        if (
          order.length !== ids.size ||
          order.some((c) => !ids.has(c)) ||
          new Set(order).size !== order.length
        )
          out.push("order.teachingOrder must list every concept id exactly once");
        const pos = new Map(order.map((c, i) => [c, i]));
        for (const c of v.concepts)
          for (const r of c.relations)
            if (r.kind === "requires" && (pos.get(r.target) ?? -1) > (pos.get(c.id) ?? -1))
              out.push(
                `${c.id} requires ${r.target}, so ${r.target} must come first in teachingOrder`,
              );
        for (const c of v.concepts)
          if (!v.order.bridges.some((b) => b.conceptId === c.id))
            out.push(`order.bridges is missing ${c.id}`);
        return out;
      },
      {
        advise: (v) => [
          ...v.concepts.flatMap((c) =>
            this.checker.length(
              `${c.id}'s thesis`,
              c.thesis,
              LIMITS.thesis,
              P.PROMPT_BUDGETS.thesis,
            ),
          ),
          ...v.order.bridges.flatMap((b) => [
            ...this.checker.length(
              `the bridge "learned" of ${b.conceptId}`,
              b.learned,
              LIMITS.bridge,
              P.PROMPT_BUDGETS.bridge,
            ),
            ...this.checker.length(
              `the bridge "next" of ${b.conceptId}`,
              b.next,
              LIMITS.bridge,
              P.PROMPT_BUDGETS.bridge,
            ),
          ]),
        ],
      },
    );

    // Reconcile tiers with the structure: attached units are supporting; loose supporting units become "other".
    const attached = new Set(this.structure.concepts.flatMap((c) => c.supportingUnitIds));
    for (const id of attached)
      if (this.classification[id]?.tier === "other") {
        this.classification[id] = {
          ...this.classification[id]!,
          tier: "supporting",
          category: "plumbing",
        };
        this.otherReasons.delete(id);
      }
    for (const id of this.unitsOf(["supporting"]))
      if (!attached.has(id)) {
        this.classification[id] = {
          ...this.classification[id]!,
          tier: "other",
          category: "minor-refactor",
        };
        this.otherReasons.set(id, "A small supporting edit that isn't needed to follow the story");
      }
    this.event({
      type: "stage",
      stage: "structure",
      status: "done",
      detail: plural(this.structure.concepts.length, "concept"),
    });
  }

  // ── S4+S5 narrative (problem + solution) ─────────────────────────

  private async narrativeStage() {
    this.event({ type: "stage", stage: "narrative", status: "start" });
    const s = this.structure!;
    const primary = s.concepts.flatMap((c) => c.unitIds);
    const conceptIds = new Set(s.concepts.map((c) => c.id));
    const user = [
      changeHeader(this.input.source, this.input.meta),
      repoGist(this.input.repoContext),
      this.briefText(),
      findingsText(this.findings, this.registry),
      contextWindowsText(this.registry, 10_000),
      s.concepts.length ? conceptsText(s) : section("concepts", "(none — only mechanical changes)"),
      section(
        "key_code",
        primary.length
          ? packUnits(this.input.inventory, primary, this.limits.narrativeBudgetTokens, {
              context: 3,
              maxLines: 60,
            }).text
          : packUnits(
              this.input.inventory,
              this.input.inventory.units.map((u) => u.id),
              8000,
              { changedOnly: true, maxLines: 20 },
            ).text,
      ),
    ].join("\n\n");
    const system = `${P.PREAMBLE}\n\n${P.VOICE}`;
    try {
      this.narrative = await this.call(
        "narrative",
        "writing",
        NarrativeCall,
        P.NARRATIVE,
        user,
        (v) => {
          const out: string[] = [];
          for (const [name, ch] of [
            ["problem", v.problem],
            ["solution", v.solution],
          ] as const) {
            const refIds = new Set(ch.refs.map((r) => r.id));
            const claimIds = new Set(ch.claims.map((c) => c.id));
            out.push(...this.checker.refs(ch.refs, `${name}.refs`));
            out.push(...this.checker.claims(ch.claims, refIds, `${name}.claims`));
            out.push(...this.checker.blocks(ch.body, refIds, conceptIds, `${name}.body`));
            const texts = [...blockTexts(ch.body), ...ch.claims.map((c) => c.text)];
            if (name === "problem") texts.push(v.problem.affected);
            else texts.push(v.solution.whyItWorks);
            out.push(
              ...this.checker.tokens(
                texts,
                { refs: refIds, claims: claimIds, concepts: conceptIds },
                name,
              ),
            );
          }
          out.push(...this.checker.diagram(v.solution.before, conceptIds, "solution.before", 10));
          out.push(...this.checker.diagram(v.solution.after, conceptIds, "solution.after", 10));
          return out;
        },
        {
          system,
          advise: (v) => [
            ...this.checker.length(
              "headline",
              v.headline,
              LIMITS.headline,
              P.PROMPT_BUDGETS.headline,
            ),
            ...this.checker.refAdvice(v.problem.refs, "problem.refs"),
            ...this.checker.refAdvice(v.solution.refs, "solution.refs"),
            ...this.checker.blockAdvice(v.problem.body, "problem.body"),
            ...this.checker.blockAdvice(v.solution.body, "solution.body"),
            ...this.checker.diagramAdvice(v.solution.before, "solution.before"),
            ...this.checker.diagramAdvice(v.solution.after, "solution.after"),
          ],
        },
      );
      this.event({ type: "stage", stage: "narrative", status: "done" });
    } catch (e) {
      if (!isEngineError(e, "MODEL_OUTPUT_INVALID")) throw e;
      this.warn(
        "NARRATIVE_FAILED",
        "The problem and solution chapters could not be written reliably.",
      );
      this.event({ type: "stage", stage: "narrative", status: "failed" });
    }
  }

  // ── S7 per-concept presentation (parallel) ──────────────────────

  private async presentStage() {
    const s = this.structure!;
    if (s.concepts.length === 0) {
      this.event({ type: "stage", stage: "present", status: "skipped" });
      return;
    }
    this.event({
      type: "stage",
      stage: "present",
      status: "start",
      detail: plural(s.concepts.length, "concept"),
    });
    this.progress.total("present", s.concepts.length);
    const conceptIds = new Set(s.concepts.map((c) => c.id));
    const system = `${P.PREAMBLE}\n\n${P.VOICE}`;
    const order = s.order.teachingOrder;
    await Promise.all(
      order.map(async (cid, i) => {
        const c = s.concepts.find((x) => x.id === cid)!;
        const bridge = s.order.bridges.find((b) => b.conceptId === cid);
        const code = packUnits(
          this.input.inventory,
          [...c.unitIds, ...c.supportingUnitIds],
          this.limits.presentBudgetTokens,
          { context: 6, maxLines: 160 },
        );
        // the diff blocks the reader shows for this step: the concept's own hunks
        // (those whose changed lines the model can see), each gets a walkthrough note
        const included = new Set(code.includedUnitIds);
        const printed = printedHunks(code.text);
        const hunks = stepHunks(
          this.input.inventory,
          c.unitIds.filter((u) => included.has(u)),
        ).filter((h) => printed.has(h.id));
        const user = [
          section(
            "story_so_far",
            [
              `Change: ${this.narrative?.headline ?? this.input.meta.title}`,
              this.narrative ? `Problem: ${this.narrative.problem.headline}` : "",
              this.narrative ? `Solution: ${this.narrative.solution.headline}` : "",
            ]
              .filter(Boolean)
              .join("\n"),
          ),
          conceptsText(s),
          section(
            "this_step",
            `You are writing step ${i + 1} of ${order.length}: ${c.id} "${c.title}"\nThesis: ${c.thesis}\nKicker: ${c.kicker}${bridge ? `\nBridge after this step: ${bridge.learned} / ${bridge.next}` : ""}`,
          ),
          section("step_hunks", stepHunksText(hunks)),
          section("code", code.text),
          contextWindowsText(this.registry, 6000),
        ].join("\n\n");
        try {
          const out = await this.call(
            `present:${cid}`,
            "writing",
            PresentCall,
            P.PRESENT,
            user,
            (v) => this.checkPresent(v, cid, conceptIds),
            {
              system,
              advise: (v) => [
                ...walkthroughAdvice(v, hunks, this.input.inventory),
                ...this.checker.refAdvice(v.refs, "refs"),
                ...this.checker.blockAdvice(v.body, "body"),
                ...v.tourOrder
                  .filter((r) => !v.refs.some((x) => x.id === r))
                  .map((r) => `tourOrder uses ${r}, which is not one of your refs`),
              ],
            },
          );
          this.presented.set(cid, out);
        } catch (e) {
          if (!isEngineError(e, "MODEL_OUTPUT_INVALID")) throw e;
          this.warn(
            "CONCEPT_FAILED",
            `Step "${c.title}" could not be written in full; showing its code with a short summary.`,
          );
        }
      }),
    );
    this.event({ type: "stage", stage: "present", status: "done" });
  }

  private checkPresent(v: PresentCall, cid: string, conceptIds: Set<string>): string[] {
    const out: string[] = [];
    if (v.conceptId !== cid) out.push(`conceptId must be ${cid}`);
    const refIds = new Set(v.refs.map((r) => r.id));
    const claimIds = new Set(v.claims.map((c) => c.id));
    out.push(...this.checker.refs(v.refs, "refs"));
    out.push(...this.checker.claims(v.claims, refIds, "claims"));
    out.push(...this.checker.blocks(v.body, refIds, conceptIds, "body"));
    out.push(
      ...this.checker.tokens(
        [...blockTexts(v.body), v.why, ...v.claims.map((c) => c.text)],
        { refs: refIds, claims: claimIds, concepts: conceptIds },
        "text",
      ),
    );
    if (v.layout !== "diagram-only" && v.refs.length === 0)
      out.push("define at least one code ref (layout needs code)");
    // notes (coverage, order, lines, lengths) and tourOrder are advisory: a
    // walkthrough with a gap is still worth more than a failed step
    return out;
  }

  // ── S8 synthesis ───────────────────────────────────────────────

  private async synthesisStage() {
    const s = this.structure!;
    if (s.concepts.length === 0) {
      this.event({ type: "stage", stage: "synthesis", status: "skipped" });
      return;
    }
    this.event({ type: "stage", stage: "synthesis", status: "start" });
    const conceptIds = new Set(s.concepts.map((c) => c.id));
    const others = this.otherGroups();
    const user = [
      section(
        "story",
        [
          `Headline: ${this.narrative?.headline ?? this.input.meta.title}`,
          this.narrative
            ? `Problem: ${this.narrative.problem.headline} — affected: ${this.narrative.problem.affected}`
            : "",
          this.narrative
            ? `Solution: ${this.narrative.solution.headline} — why it works: ${this.narrative.solution.whyItWorks}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
      ),
      conceptsText(s),
      section("bridges", s.order.bridges.map((b) => `${b.conceptId}: ${b.learned}`).join("\n")),
      section("other_changes", others.map((g) => `${g.label}: ${g.reason}`).join("\n") || "(none)"),
    ].join("\n\n");
    try {
      this.synthesis = await this.call(
        "synthesis",
        "writing",
        SynthesisCall,
        P.SYNTHESIS,
        user,
        (v) => {
          const out = this.checker.diagram(v.flow, conceptIds, "flow", 10);
          for (const k of v.answers.keyPieces)
            if (!conceptIds.has(k.conceptId)) out.push(`keyPieces: unknown concept ${k.conceptId}`);
          const missing = [...conceptIds].filter(
            (c) => !v.answers.keyPieces.some((k) => k.conceptId === c),
          );
          if (missing.length) out.push(`keyPieces is missing ${missing.join(", ")}`);
          out.push(
            ...this.checker.tokens(
              [v.summary],
              { refs: new Set(), claims: new Set(), concepts: conceptIds },
              "summary",
            ),
          );
          return out;
        },
        {
          system: `${P.PREAMBLE}\n\n${P.VOICE}`,
          advise: (v) => this.checker.diagramAdvice(v.flow, "flow"),
        },
      );
      this.event({ type: "stage", stage: "synthesis", status: "done" });
    } catch (e) {
      if (!isEngineError(e, "MODEL_OUTPUT_INVALID")) throw e;
      this.warn("SYNTHESIS_FAILED", "The closing synthesis could not be written reliably.");
      this.event({ type: "stage", stage: "synthesis", status: "failed" });
    }
  }

  // ── assembly (S9) ──────────────────────────────────────────────

  private otherGroups(): OtherChangeGroup[] {
    const byCat = new Map<OtherCategory, string[]>();
    for (const u of this.input.inventory.units) {
      const c = this.classification[u.id];
      if (c?.tier !== "other") continue;
      const cat = (OTHER.has(c.category) ? c.category : "other") as OtherCategory;
      byCat.set(cat, [...(byCat.get(cat) ?? []), u.id]);
    }
    let n = 0;
    return [...byCat.entries()]
      .sort((a, b) => OTHER_CATEGORIES.indexOf(a[0]) - OTHER_CATEGORIES.indexOf(b[0]))
      .map(([category, unitIds]) => {
        const us = unitIds.map((id) => this.units.get(id)!);
        const fileIds = new Set(us.map((u) => u.fileId));
        const perFile = FILE_CATEGORIES.has(category);
        const count = perFile ? fileIds.size : us.length;
        const reasons = [
          ...new Set(unitIds.map((id) => this.otherReasons.get(id)).filter(Boolean)),
        ];
        return {
          id: `G${++n}`,
          category,
          label: `${count} ${OTHER_LABELS[category][count === 1 ? 0 : 1]}`,
          reason:
            reasons.length === 1
              ? reasons[0]!
              : (DEFAULT_REASONS[category] ?? reasons[0] ?? "Not part of the main story"),
          unitIds,
          stats: {
            files: fileIds.size,
            additions: us.reduce((a, u) => a + u.stats.additions, 0),
            deletions: us.reduce((a, u) => a + u.stats.deletions, 0),
          },
        };
      });
  }

  private assemble(mode: "partial" | "final"): AnalyzeResult {
    const space = new IdSpace();
    const storyRefs: ChangeStory["storyRefs"] = [];
    const n = this.narrative;
    const story: ChangeStory = {
      schemaVersion: STORY_SCHEMA_VERSION,
      id: this.storyId(),
      source: this.input.source,
      meta: this.input.meta,
      status: "running",
      headline: n?.headline ?? this.input.meta.title,
      concepts: [],
      teachingOrder: this.structure?.order.teachingOrder ?? [],
      otherChanges: this.otherGroups(),
      classification: { ...this.classification },
      contextFiles: this.registry.list(),
      coverage: { totalUnits: 0, meaningful: 0, supporting: 0, other: 0, unassigned: [] },
      provenance: {
        pipelineVersion: PIPELINE_VERSION,
        generatedAt: new Date().toISOString(),
        stages: [...this.stages],
      },
      warnings: [...this.warnings],
    };
    if (this.structure?.order.rationale) story.orderingRationale = this.structure.order.rationale;

    if (n) {
      const ps = space.scope();
      storyRefs.push(...n.problem.refs.map((r) => ps.codeRef(r)));
      story.problem = {
        headline: n.problem.headline,
        perspective: n.problem.perspective,
        affected: ps.text(n.problem.affected),
        body: ps.blocks(n.problem.body),
        claims: n.problem.claims.map((c) => ps.claimOf(c)),
        evidenceSummary: n.problem.evidenceSummary,
      };
      const ss = space.scope();
      storyRefs.push(...n.solution.refs.map((r) => ss.codeRef(r)));
      story.solution = {
        headline: n.solution.headline,
        body: ss.blocks(n.solution.body),
        claims: n.solution.claims.map((c) => ss.claimOf(c)),
        whyItWorks: ss.text(n.solution.whyItWorks),
      };
      if (n.solution.before && n.solution.after)
        story.solution.beforeAfter = {
          before: ss.diagram(n.solution.before),
          after: ss.diagram(n.solution.after),
          morph: true,
        };
    }

    if (this.findings) {
      story.investigation = {
        enabled: true,
        toolCalls: this.stages.find((s) => s.name === "investigate")?.toolCalls ?? 0,
        bytesRead: this.toolBytes,
        findings: this.findings.findings.map((f) => {
          const fs = space.scope();
          const refs = f.refs.map((r) => fs.codeRef(r));
          storyRefs.push(...refs);
          return {
            question: f.question,
            answer: fs.text(f.answer),
            refs: refs.map((r) => r.id),
            evidence: {
              level: f.evidence.level,
              sources: [],
              ...(f.evidence.reasoning ? { reasoning: f.evidence.reasoning } : {}),
            },
          };
        }),
      };
    }
    if (storyRefs.length) story.storyRefs = storyRefs;

    for (const cid of story.teachingOrder) {
      const c = this.structure!.concepts.find((x) => x.id === cid)!;
      const bridge = this.structure!.order.bridges.find((b) => b.conceptId === cid);
      const p = this.presented.get(cid);
      const cs = space.scope();
      const concept: Concept = {
        id: c.id,
        title: c.title,
        thesis: c.thesis,
        significance: c.significance,
        body: [],
        why: "",
        refs: [],
        unitIds: c.unitIds,
        supportingUnitIds: c.supportingUnitIds,
        relations: c.relations.map((r) => ({
          kind: r.kind,
          target: r.target,
          ...(r.note ? { note: r.note } : {}),
        })),
        presentation: { layout: "prose-then-excerpt", dimUnrelated: true },
        bridge: { learned: bridge?.learned ?? "", ...(bridge?.next ? { next: bridge.next } : {}) },
        claims: [],
      };
      if (c.kicker) concept.kicker = c.kicker;
      if (p) {
        concept.refs = p.refs.map((r) => cs.codeRef(r));
        concept.body = cs.blocks(p.body);
        concept.why = cs.text(p.why);
        concept.claims = p.claims.map((x) => cs.claimOf(x));
        // advisory checks let a stray note or tour stop through: drop those here
        const notes = p.annotations.filter((a) => this.checker.lineExists(a.at));
        const localRefs = new Set(p.refs.map((r) => r.id));
        const tour = p.tourOrder.filter((r) => localRefs.has(r));
        concept.presentation = {
          layout: p.layout,
          dimUnrelated: true,
          ...(notes.length ? { annotations: notes.map((a) => ({ at: a.at, text: a.text })) } : {}),
          ...(tour.length ? { tourOrder: tour.map((r) => cs.ref(r)) } : {}),
        };
        if (p.suggestedQuestions.length)
          concept.suggestedQuestions = p.suggestedQuestions.slice(0, 3);
      } else if (mode === "final") {
        // Degraded step (D7 degradation rules): its code, with the thesis as text.
        concept.refs = c.unitIds.map((u) => ({
          id: space.nextRef(),
          fileId: this.units.get(u)!.fileId,
          side: "new" as const,
          span: { unitId: u },
          role: "primary" as const,
        }));
        concept.body = [
          { type: "prose", text: c.thesis },
          { type: "excerpt", refs: concept.refs.map((r) => r.id) },
        ];
      }
      story.concepts.push(concept);
    }

    if (this.synthesis) {
      const ys = space.scope();
      story.synthesis = {
        summary: ys.text(this.synthesis.summary),
        flow: ys.diagram(this.synthesis.flow),
        answers: { ...this.synthesis.answers },
      };
    }

    // coverage
    const counts = countTiers(this.classification);
    const placed = new Set([
      ...story.concepts.flatMap((c) => [...c.unitIds, ...c.supportingUnitIds]),
      ...story.otherChanges.flatMap((g) => g.unitIds),
    ]);
    story.coverage = {
      totalUnits: this.input.inventory.units.length,
      ...counts,
      unassigned: this.input.inventory.units.filter((u) => !placed.has(u.id)).map((u) => u.id),
    };
    const meaningfulCount = counts.meaningful;
    if (story.concepts.length <= 1 && meaningfulCount <= 2) story.shape = "compact";

    if (mode === "final") {
      // Lengths are cosmetic: fit them instead of failing the story. What the
      // checks still find is said in words; "partial" means a part of the
      // story (the opening, a step, the synthesis) really could not be written.
      fitStory(story);
      const violations = validateStory({ ...story, status: "complete" }, this.input.inventory);
      const structural = violations.filter((v) => v.code !== "LENGTH");
      const failedPart = this.warnings.some((w) => UNWRITTEN.has(w.code));
      story.warnings = collapseWarnings([...story.warnings, ...describeViolations(structural)]);
      story.status = failedPart ? "partial" : "complete";
    }

    const unitToConcept: DiffBundle["unitToConcept"] = {};
    for (const c of story.concepts) {
      for (const u of c.unitIds) unitToConcept[u] = { conceptId: c.id, tier: "meaningful" };
      for (const u of c.supportingUnitIds)
        unitToConcept[u] = { conceptId: c.id, tier: "supporting" };
    }
    for (const g of story.otherChanges)
      for (const u of g.unitIds) unitToConcept[u] = { tier: "other", groupId: g.id };
    const bundle: DiffBundle = {
      inventory: this.input.inventory,
      contextFiles: this.registry.list(),
      contextWindows: this.registry.windows(),
      unitToConcept,
    };
    return { story, bundle };
  }

  private emitPartial() {
    if (!this.opts.onEvent) return;
    this.event({ type: "partial", story: this.assemble("partial").story });
  }

  private storyId(): string {
    return storyIdFor(this.input.source, this.input.meta, this.opts.router.profile);
  }

  // ── model calls ────────────────────────────────────────────────

  private async call<T>(
    name: string,
    role: Role,
    schema: z.ZodType<T>,
    task: string,
    user: string,
    validate: (v: T) => string[],
    opts: {
      tools?: ToolDef[];
      system?: string;
      /** Advisory checks: asked for once in the repair round, accepted afterwards. */
      advise?: (v: T) => string[];
    } = {},
  ): Promise<T> {
    const { tools, system = P.PREAMBLE, advise } = opts;
    if (this.opts.signal?.aborted) throw new EngineError("CANCELLED", "Cancelled");
    const routed = this.opts.router.for(role);
    const prompt = `${task}\n\n${user}`;
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          PIPELINE_VERSION,
          name,
          routed.runner.info.id,
          routed.model,
          ...(routed.effort ? [routed.effort] : []),
          system,
          prompt,
          tools ? this.investigation.budget : null,
        ]),
      )
      .digest("hex");
    const stageName = name.split(":")[0] as StageId;

    const cached = await this.opts.cache?.get(key);
    if (cached !== undefined) {
      const c = cached as {
        value: unknown;
        context?: ReturnType<ContextRegistry["export"]>;
        servedModel?: string;
      };
      if (c.context) this.registry.import(c.context);
      const parsed = schema.safeParse(c.value);
      if (parsed.success && validate(parsed.data).length === 0) {
        this.progress.finish(stageName, name, countDone(stageName, parsed.data));
        // a cached stage keeps the model that wrote it
        this.stages.push({
          name,
          runner: routed.runner.info.id,
          model: routed.model,
          ...(typeof c.servedModel === "string" ? { servedModel: c.servedModel } : {}),
          ...(routed.effort ? { effort: routed.effort } : {}),
          durationMs: 0,
          cached: true,
        });
        return parsed.data;
      }
    }

    const started = Date.now();
    const res = await routed.generateObject({
      system,
      messages: [{ role: "user", content: prompt }],
      schema,
      schemaName: name.split(":")[0]!,
      validate,
      ...(advise ? { advise } : {}),
      ...(this.opts.signal ? { signal: this.opts.signal } : {}),
      ...(tools ? { tools: { defs: tools, budget: this.investigation.budget } } : {}),
      onEvent: (e) => {
        if (e.type === "tool") {
          this.event({ type: "tool", stage: stageName, call: e.call });
          this.progress.tool(stageName, name, e.call);
        } else this.progress.runner(stageName, name, e);
      },
      meta: { stage: name },
    });
    this.progress.finish(stageName, name, countDone(stageName, res.value));
    const record: StageRecord = {
      name,
      runner: routed.runner.info.id,
      model: routed.model,
      ...(res.servedModel ? { servedModel: res.servedModel } : {}),
      ...(routed.effort ? { effort: routed.effort } : {}),
      durationMs: Date.now() - started,
      costKind: res.usage.costKind,
      cached: false,
    };
    if (res.usage.inputTokens !== undefined) record.inputTokens = res.usage.inputTokens;
    if (res.usage.outputTokens !== undefined) record.outputTokens = res.usage.outputTokens;
    if (res.usage.costUsd !== undefined) record.costUsd = res.usage.costUsd;
    if (res.toolTrace.length) record.toolCalls = res.toolTrace.length;
    this.toolBytes += res.toolTrace.reduce((a, t) => a + t.bytes, 0);
    this.stages.push(record);
    await this.opts.cache?.set(key, {
      value: res.value,
      ...(tools ? { context: this.registry.export() } : {}),
      ...(res.servedModel ? { servedModel: res.servedModel } : {}),
    });
    return res.value;
  }

  private event(e: PipelineEvent) {
    this.opts.onEvent?.(e);
  }

  private warn(code: string, message: string) {
    this.warnings.push({ code, message });
    this.event({ type: "warning", code, message });
  }
}

function chunk<T>(items: T[], size: number): T[][] {
  if (items.length <= size) return [items];
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Countable items a finished call completed (for stage progress). */
function countDone(stage: string, value: unknown): number {
  if (stage === "triage" || stage === "classify")
    return (value as { units?: unknown[] }).units?.length ?? 0;
  if (stage === "present") return 1;
  return 0;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function countTiers(c: Record<string, UnitClassification>) {
  const out = { meaningful: 0, supporting: 0, other: 0 };
  for (const v of Object.values(c)) out[v.tier]++;
  return out;
}

function mechanicalCategory(u: ChangeUnit, status: string): [OtherCategory, string] {
  const s = (sig: string) => u.signals.find((x) => x.signal === sig);
  for (const [sig, cat] of [
    ["lockfile", "lockfile"],
    ["generated", "generated"],
    ["minified", "generated"],
    ["vendored", "vendored"],
    ["binary", "binary"],
    ["snapshot", "snapshot"],
    ["rename-only", "rename"],
  ] as const) {
    const hit = s(sig);
    if (hit) return [cat, hit.reason];
  }
  if (status === "mode-changed") return ["other", "Only the file mode changed"];
  return ["other", "No textual changes"];
}

const FILE_CATEGORIES = new Set<OtherCategory>([
  "generated",
  "lockfile",
  "vendored",
  "binary",
  "snapshot",
  "rename",
]);

const OTHER_LABELS: Record<OtherCategory, [string, string]> = {
  formatting: ["formatting change", "formatting changes"],
  imports: ["import change", "import changes"],
  rename: ["renamed file", "renamed files"],
  generated: ["generated file", "generated files"],
  lockfile: ["dependency lockfile", "dependency lockfiles"],
  snapshot: ["snapshot file", "snapshot files"],
  vendored: ["vendored file", "vendored files"],
  binary: ["binary file", "binary files"],
  boilerplate: ["boilerplate change", "boilerplate changes"],
  repetitive: ["repeated edit", "repeated edits"],
  "test-update": ["test update", "test updates"],
  "dependency-bump": ["dependency bump", "dependency bumps"],
  docs: ["documentation change", "documentation changes"],
  "minor-refactor": ["minor refactor", "minor refactors"],
  other: ["other change", "other changes"],
};

const DEFAULT_REASONS: Partial<Record<OtherCategory, string>> = {
  formatting: "Only formatting or whitespace changed",
  imports: "Only import statements changed",
  generated: "Generated by tools, not written by hand",
  lockfile: "Dependency lockfiles follow from manifest changes",
  repetitive: "The same mechanical edit repeated in several places",
  "test-update": "Tests adjusted to the change without new behavior",
  "dependency-bump": "Version bumps without behavioral effect on this change",
  docs: "Documentation edits",
  "minor-refactor": "Small edits that aren't needed to follow the story",
};
