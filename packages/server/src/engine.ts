// The engine: input → raw change → inventory → (consent) → story. Used by the
// HTTP job runner and, through it, by the CLI (Epic 02).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildInventory, isHardMechanical } from "@himyc/inventory";
import {
  ClaudeCodeRunner,
  DEFAULT_PROFILES,
  LATEST_MODELS,
  ModelRouter,
  type ModelRunner,
  PINNED_MODELS,
  type Profile,
  type RunnerStatus,
} from "@himyc/models";
import {
  analyzeChange,
  DEFAULT_INVESTIGATION,
  DEFAULT_LIMITS,
  type PipelineEvent,
  storyIdFor,
} from "@himyc/pipeline";
import {
  type ChangeInventory,
  type ChangeStory,
  type DiffBundle,
  describeSource,
  type EgressPreview,
  EngineError,
  isExcludedModel,
  isModelAlias,
  type LocateRequest,
  type ModelChoice,
  type ModelOption,
  type ModelSetting,
  type ModelSettings,
  modelLabel,
  type SettingsResponse,
  type SourceRef,
} from "@himyc/schema";
import {
  assertSafeRevs,
  GitHubApi,
  GitHubSource,
  LocalGitSource,
  locateChange,
  parseInput,
  type RawChange,
  TokenChain,
} from "@himyc/sources";
import type { Store } from "@himyc/store";
import { checkFolders } from "./pages";

/** A model name as Claude Code reports it ("claude-opus-5-5", "claude-opus-5-5[1m]"). */
const SAFE_MODEL = /^[\w.:\-[\]@/]{1,100}$/;

export interface EngineOptions {
  store: Store;
  /** Defaults to the user's own Claude Code CLI. Tests inject other runners. */
  runner?: ModelRunner;
}

export interface GenerateOptions {
  models?: ModelChoice;
  investigation?: boolean;
  allowLarge?: boolean;
  signal?: AbortSignal;
  onEvent?: (e: PipelineEvent) => void;
}

/** A resolved change, ready for consent and analysis. */
export interface PreparedChange {
  ref: SourceRef;
  raw: RawChange;
  inventory: ChangeInventory;
  repoKey: string;
}

export type RunModel = NonNullable<EgressPreview["models"]>[number];

/** "bovi@85b44e2" (the commit a revision resolved to) and the change's subject. */
export function changeOf(p: Pick<PreparedChange, "raw">): { label: string; subject?: string } {
  const ref = p.raw.source;
  const head = p.raw.meta.headSha;
  const label = describeSource(
    ref.kind === "local-commit" && /^[0-9a-f]{7,40}$/i.test(head) ? { ...ref, rev: head } : ref,
    { short: true },
  ).replace(/@([0-9a-f]{7})[0-9a-f]{33}$/i, "@$1");
  const title = p.raw.meta.title?.trim();
  // a range of several commits is titled after its latest one: say it is one of many
  const commits = p.raw.meta.commits;
  const latest = commits.at(-1)?.subject.trim();
  const subject =
    commits.length > 1 && title && title === latest
      ? `${commits.length} commits, up to “${title}”`
      : title;
  return { label, ...(subject ? { subject } : {}) };
}

export class Engine {
  readonly store: Store;
  readonly runner: ModelRunner;

  /** One diagnostics file per Claude Code call (no prompts, no answers). */
  get logDir(): string {
    return join(this.store.root, "logs");
  }

  constructor(opts: EngineOptions) {
    this.store = opts.store;
    // HIMYC_CALL_TIMEOUT_MS: how long one Claude Code call may take (default 10 minutes)
    const timeout = Number(process.env.HIMYC_CALL_TIMEOUT_MS);
    this.runner =
      opts.runner ??
      new ClaudeCodeRunner({
        logDir: this.logDir,
        ...(timeout > 0 ? { defaultTimeoutMs: timeout } : {}),
      });
  }

  /** Resolve the input and build its inventory. No model is involved yet. */
  async prepare(
    input: string | SourceRef,
    onProgress?: (phase: string, detail?: string) => void,
    opts: { allowLargeClone?: boolean } = {},
  ): Promise<PreparedChange> {
    const ref = typeof input === "string" ? parseInput(input) : input;
    assertSafeRevs(ref);
    const progress = (e: { phase: string; detail?: string }) => onProgress?.(e.phase, e.detail);
    const raw =
      ref.kind === "local-commit" || ref.kind === "local-range"
        ? await new LocalGitSource().resolve(ref, { onProgress: progress })
        : await new GitHubSource({ cacheDir: this.store.reposDir, auth: new TokenChain() }).resolve(
            ref,
            { onProgress: progress, ...(opts.allowLargeClone ? { allowLargeClone: true } : {}) },
          );
    onProgress?.("Listing the changes");
    const inventory = await buildInventory(raw.unifiedDiff, {
      ...(raw.repoContext.gitattributes ? { gitattributes: raw.repoContext.gitattributes } : {}),
      readHead: (path, side) => raw.files.read(path, side),
    });
    const repoKey = this.repoKeyOf(ref);
    if ("repoPath" in ref) this.store.addRecentRepo(ref.repoPath);
    return { ref, raw, inventory, repoKey };
  }

  /** Finds a GitHub change in a repository on this computer, by its commit ids. */
  locate(ref: LocateRequest["source"], folder: string) {
    if (ref.kind !== "github-pr" && ref.kind !== "github-commit" && ref.kind !== "github-compare")
      throw new EngineError("INPUT_INVALID", "Only a GitHub change can be looked for locally");
    return locateChange(new GitHubApi(new TokenChain()), ref, folder);
  }

  /** Fails with a typed error when the model provider can't be used. */
  async checkRunner(): Promise<RunnerStatus> {
    const status = await this.runner.status();
    if (!status.available || status.authenticated === false)
      throw new EngineError(
        status.available ? "PROVIDER_AUTH_FAILED" : "PROVIDER_NOT_INSTALLED",
        status.detail,
        status.fix ? { hint: status.fix } : {},
      );
    return status;
  }

  /** The default profile with the user's model and effort choices applied. */
  /**
   * The profile for a run: the saved settings (Settings page, `himyc
   * settings`), with a run's own choice (CLI flags) on top. Sorting and
   * questions follow the analysis model and its effort unless set.
   */
  profile(choice: ModelChoice = {}): Profile {
    const base = { ...DEFAULT_PROFILES["claude-plan"]!, runner: this.runner.info.id };
    const saved = this.store.modelSettings();
    // a run's choice wins field by field; an unset field keeps the saved one
    const given = (s: ModelSetting | undefined): ModelSetting | undefined =>
      s && (s.model || s.effort)
        ? { ...(s.model ? { model: s.model } : {}), ...(s.effort ? { effort: s.effort } : {}) }
        : undefined;
    const main = { ...given(saved.main), ...given(choice.main) };
    const mainModel = main.model ?? base.default;
    // a group with no model of its own follows the analysis model, at its effort
    const follow = (s: ModelSetting | undefined) => ({
      model: s?.model ?? mainModel,
      effort: s?.effort ?? (s?.model ? undefined : main.effort),
    });
    const light = follow(given(choice.light) ?? given(saved.light));
    const questions = follow(saved.questions);
    const effort: NonNullable<Profile["effort"]> = {};
    if (main.effort) Object.assign(effort, { analysis: main.effort, writing: main.effort });
    if (light.effort) effort.light = light.effort;
    if (questions.effort) effort.questions = questions.effort;
    return {
      runner: base.runner,
      default: mainModel,
      roles: {
        analysis: mainModel,
        writing: mainModel,
        light: light.model,
        questions: questions.model,
      },
      ...(Object.keys(effort).length ? { effort } : {}),
    };
  }

  /** Profile for answering questions: the settings' questions model and effort. */
  questionProfile(setting?: ModelSetting): Profile {
    const base = this.profile();
    if (!setting?.model && !setting?.effort) return base;
    return {
      ...base,
      roles: { ...base.roles, ...(setting.model ? { questions: setting.model } : {}) },
      effort: {
        ...base.effort,
        ...(setting.effort ? { questions: setting.effort } : {}),
      },
    };
  }

  /** The saved model settings, and what they mean today (names with versions). */
  settings(): SettingsResponse {
    const p = this.profile();
    const of = (model: string, effort?: string) => ({
      model,
      label: modelLabel(this.resolveModel(model)),
      ...(effort ? { effort } : {}),
    });
    return {
      models: this.store.modelSettings(),
      explainTests: this.store.explainTests(),
      exportFolders: this.store.exportFolders(),
      effective: {
        main: of(p.roles.writing ?? p.default, p.effort?.writing),
        light: of(p.roles.light ?? p.default, p.effort?.light),
        questions: of(p.roles.questions ?? p.default, p.effort?.questions),
      },
    };
  }

  saveModelSettings(models: ModelSettings) {
    for (const s of [models.main, models.light, models.questions])
      if (s?.model && isExcludedModel(s.model))
        throw new EngineError("INPUT_INVALID", `${modelLabel(s.model)} is not used by this app`, {
          hint: "Choose Opus, Sonnet or Fable.",
        });
    this.store.saveModelSettings(models);
  }

  /** Folders whose exported pages the home page lists; a new one must be a folder. */
  saveExportFolders(folders: string[]) {
    this.store.saveExportFolders(checkFolders(this.store.exportFolders(), folders));
  }

  repoKeyOf(ref: SourceRef): string {
    return "repoPath" in ref ? ref.repoPath : `${ref.host}/${ref.owner}/${ref.repo}`;
  }

  storyId(p: PreparedChange, choice?: ModelChoice): string {
    return storyIdFor(p.raw.source, p.raw.meta, this.profile(choice));
  }

  /**
   * Models offered in the UI: aliases follow the latest version and are
   * labelled with the one they resolve to today ("Opus 5.5 · always the
   * latest"); full names pin a version.
   */
  async models(): Promise<ModelOption[]> {
    const aliases = (await this.runner.listModels()).filter((m) => !isExcludedModel(m.id));
    const served = this.servedModels();
    return [
      ...aliases.map((m) => {
        const resolves = served[m.id]?.model ?? m.latest ?? LATEST_MODELS[m.id];
        return {
          id: m.id,
          label: modelLabel(resolves ?? m.id),
          note: "always the latest",
          ...(resolves ? { resolvesTo: resolves } : {}),
        };
      }),
      ...PINNED_MODELS.filter((id) => !isExcludedModel(id)).map((id) => ({
        id,
        label: modelLabel(id),
      })),
    ];
  }

  /** What each alias resolved to the last time a call reported it (data dir). */
  servedModels(): Record<string, { model: string; seenAt: string }> {
    try {
      const raw = JSON.parse(readFileSync(this.servedFile, "utf8")) as unknown;
      if (!raw || typeof raw !== "object") return {};
      const out: Record<string, { model: string; seenAt: string }> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const e = v as { model?: unknown; seenAt?: unknown };
        if (isModelAlias(k) && typeof e?.model === "string" && SAFE_MODEL.test(e.model))
          out[k] = { model: e.model, seenAt: typeof e.seenAt === "string" ? e.seenAt : "" };
      }
      return out;
    } catch {
      return {};
    }
  }

  /** Remember what an alias resolved to (called whenever a call reports its model). */
  rememberServed(requested: string, served: string) {
    const alias = requested.trim().toLowerCase();
    if (!isModelAlias(alias) || !SAFE_MODEL.test(served)) return;
    const all = this.servedModels();
    if (all[alias]?.model === served) return;
    all[alias] = { model: served, seenAt: new Date().toISOString() };
    try {
      mkdirSync(dirname(this.servedFile), { recursive: true });
      writeFileSync(this.servedFile, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // a label cache only
    }
  }

  /** A router for one run, which learns what the aliases resolve to. */
  router(profile: Profile): ModelRouter {
    return new ModelRouter(
      new Map([[this.runner.info.id, this.runner]]),
      profile,
      {},
      { onServed: (requested, served) => this.rememberServed(requested, served) },
    );
  }

  private get servedFile(): string {
    return join(this.store.root, "models.json");
  }

  /** The model an alias or full name stands for today: "opus" → "claude-opus-5-5". */
  resolveModel(id: string): string {
    if (!isModelAlias(id)) return id;
    return this.servedModels()[id]?.model ?? LATEST_MODELS[id] ?? id;
  }

  /**
   * The two models a run uses, named with their version ("Opus 5.5"): one for
   * the analysis and the writing, one for sorting the changes.
   */
  runModels(choice: ModelChoice = {}): RunModel[] {
    const p = this.profile(choice);
    const entry = (role: RunModel["role"], model: string, effort?: string): RunModel => ({
      label: modelLabel(this.resolveModel(model)),
      role,
      ...(effort ? { effort } : {}),
    });
    return [
      entry("analysis and writing", p.roles.writing ?? p.default, p.effort?.writing),
      entry("sorting", p.roles.light ?? p.default, p.effort?.light),
    ];
  }

  /** What would leave the machine (Epic 13 D13.1). */
  preview(
    p: PreparedChange,
    status: RunnerStatus,
    investigation = true,
    models?: ModelChoice,
  ): EgressPreview {
    // tests aren't sent when they aren't explained ("Explain the tests" off)
    const isTest = (u: (typeof p.inventory.units)[number]) =>
      !this.store.explainTests() && u.signals.some((s) => s.signal === "test-file");
    const sent = p.inventory.units.filter((u) => !isHardMechanical(u) && !isTest(u));
    const files = new Set(sent.map((u) => u.fileId));
    const testFiles = new Set(
      p.inventory.units
        .filter((u) => isTest(u) && !isHardMechanical(u) && !files.has(u.fileId))
        .map((u) => u.fileId),
    );
    const lines = p.inventory.hunks.filter((h) => files.has(h.fileId)).flatMap((h) => h.lines);
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const m = p.raw.meta;
    const e = this.runner.info.egress;
    return {
      change: changeOf(p),
      models: this.runModels(models),
      changedLines: sent.reduce((a, u) => a + u.lineIds.length, 0),
      lineLimit: DEFAULT_LIMITS.maxRelevantLines,
      repo: p.repoKey,
      recipient: e.recipient,
      runner: this.runner.info.id,
      files: files.size,
      diffKb: Math.ceil(lines.reduce((a, l) => a + l.text.length + 1, 0) / 1024),
      alsoIncluded: [
        m.description ? "the description" : "",
        plural(m.commits.length, "commit message"),
        m.linkedIssues.length ? plural(m.linkedIssues.length, "linked issue") : "",
        p.raw.repoContext.readme ? "a README excerpt" : "",
      ].filter(Boolean),
      investigation: {
        enabled: investigation,
        maxCalls: DEFAULT_INVESTIGATION.budget.maxCalls,
      },
      neverSent: p.inventory.files.length - files.size - testFiles.size,
      ...(testFiles.size ? { testsSetAside: testFiles.size } : {}),
      billing: status.billingNote ?? "Claude Code's configured account",
      policy: e.policySummary,
    };
  }

  hasConsent(p: PreparedChange): boolean {
    return this.store.hasConsent(p.repoKey, this.runner.info.id);
  }

  recordConsent(p: PreparedChange) {
    this.store.recordConsent(p.repoKey, this.runner.info.id);
  }

  /** Run the analysis and save the story. The caller has checked consent. */
  async generate(
    p: PreparedChange,
    opts: GenerateOptions = {},
  ): Promise<{ story: ChangeStory; bundle: DiffBundle; dir: string }> {
    if (!this.hasConsent(p))
      throw new EngineError(
        "INPUT_INVALID",
        "Consent is required before sending code to a model provider",
      );
    const router = this.router(this.profile(opts.models));
    const { story, bundle } = await analyzeChange(
      {
        source: p.raw.source,
        meta: p.raw.meta,
        repoContext: p.raw.repoContext,
        inventory: p.inventory,
        reader: p.raw.files,
        warnings: p.raw.warnings,
      },
      {
        router,
        investigation: { ...DEFAULT_INVESTIGATION, enabled: opts.investigation !== false },
        cache: this.store.stageCache(),
        explainTests: this.store.explainTests(),
        allowLarge: !!opts.allowLarge,
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      },
    );
    const dir = this.store.saveStory(story, bundle);
    return { story, bundle, dir };
  }
}
