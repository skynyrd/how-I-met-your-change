// The engine: input → raw change → inventory → (consent) → story. Used by the
// HTTP job runner and, through it, by the CLI (Epic 02).
import { join } from "node:path";
import { buildInventory, isHardMechanical } from "@himyc/inventory";
import {
  ClaudeCodeRunner,
  DEFAULT_PROFILES,
  ModelRouter,
  type ModelRunner,
  type Profile,
  type RunnerStatus,
} from "@himyc/models";
import {
  analyzeChange,
  DEFAULT_INVESTIGATION,
  type PipelineEvent,
  storyIdFor,
} from "@himyc/pipeline";
import {
  type ChangeInventory,
  type ChangeStory,
  type DiffBundle,
  type EgressPreview,
  EngineError,
  type ModelChoice,
  type ModelOption,
  type ModelSetting,
  type SourceRef,
} from "@himyc/schema";
import {
  assertSafeRevs,
  GitHubSource,
  LocalGitSource,
  parseInput,
  type RawChange,
  TokenChain,
} from "@himyc/sources";
import type { Store } from "@himyc/store";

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

export class Engine {
  readonly store: Store;
  readonly runner: ModelRunner;

  /** One diagnostics file per Claude Code call (no prompts, no answers). */
  get logDir(): string {
    return join(this.store.root, "logs");
  }

  constructor(opts: EngineOptions) {
    this.store = opts.store;
    this.runner = opts.runner ?? new ClaudeCodeRunner({ logDir: this.logDir });
  }

  /** Resolve the input and build its inventory. No model is involved yet. */
  async prepare(
    input: string | SourceRef,
    onProgress?: (phase: string, detail?: string) => void,
  ): Promise<PreparedChange> {
    const ref = typeof input === "string" ? parseInput(input) : input;
    assertSafeRevs(ref);
    const progress = (e: { phase: string; detail?: string }) => onProgress?.(e.phase, e.detail);
    const raw =
      ref.kind === "local-commit" || ref.kind === "local-range"
        ? await new LocalGitSource().resolve(ref, { onProgress: progress })
        : await new GitHubSource({ cacheDir: this.store.reposDir, auth: new TokenChain() }).resolve(
            ref,
            { onProgress: progress },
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
  profile(choice: ModelChoice = {}): Profile {
    const base = { ...DEFAULT_PROFILES["claude-plan"]!, runner: this.runner.info.id };
    const main = choice.main?.model;
    const light = choice.light?.model;
    const roles = {
      ...base.roles,
      ...(main ? { analysis: main, writing: main, questions: main } : {}),
      ...(light ? { light } : {}),
    };
    const effort: Profile["effort"] = {};
    if (choice.main?.effort)
      Object.assign(effort, {
        analysis: choice.main.effort,
        writing: choice.main.effort,
        questions: choice.main.effort,
      });
    if (choice.light?.effort) effort.light = choice.light.effort;
    return {
      runner: base.runner,
      default: main ?? base.default,
      roles,
      ...(Object.keys(effort).length ? { effort } : {}),
    };
  }

  /** Profile for answering questions: the chosen model (default sonnet) and effort. */
  questionProfile(setting?: ModelSetting): Profile {
    const base = this.profile();
    return {
      ...base,
      roles: { ...base.roles, ...(setting?.model ? { questions: setting.model } : {}) },
      ...(setting?.effort ? { effort: { questions: setting.effort } } : {}),
    };
  }

  repoKeyOf(ref: SourceRef): string {
    return "repoPath" in ref ? ref.repoPath : `${ref.host}/${ref.owner}/${ref.repo}`;
  }

  storyId(p: PreparedChange, choice?: ModelChoice): string {
    return storyIdFor(p.raw.source, p.raw.meta, this.profile(choice));
  }

  /** Models offered in the UI: aliases follow the latest version; full names pin one. */
  async models(): Promise<ModelOption[]> {
    const aliases = await this.runner.listModels();
    return [
      ...aliases.map((m) => ({ id: m.id, label: m.label, note: "always the latest" })),
      { id: "claude-fable-5-1", label: "Fable 5.1" },
      { id: "claude-opus-5-5", label: "Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Sonnet 5.5" },
      { id: "claude-haiku-4-5-20251001", label: "Haiku 4.5" },
    ];
  }

  /** What would leave the machine (Epic 13 D13.1). */
  preview(p: PreparedChange, status: RunnerStatus, investigation = true): EgressPreview {
    const sent = p.inventory.units.filter((u) => !isHardMechanical(u));
    const files = new Set(sent.map((u) => u.fileId));
    const lines = p.inventory.hunks.filter((h) => files.has(h.fileId)).flatMap((h) => h.lines);
    const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
    const m = p.raw.meta;
    const e = this.runner.info.egress;
    return {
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
      neverSent: p.inventory.files.length - files.size,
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
    const router = new ModelRouter(
      new Map([[this.runner.info.id, this.runner]]),
      this.profile(opts.models),
    );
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
        allowLarge: !!opts.allowLarge,
        ...(opts.signal ? { signal: opts.signal } : {}),
        ...(opts.onEvent ? { onEvent: opts.onEvent } : {}),
      },
    );
    const dir = this.store.saveStory(story, bundle);
    return { story, bundle, dir };
  }
}
