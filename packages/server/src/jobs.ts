// One analysis job per story request: in memory, cancellable, replayable events (Epic 02).
import { randomUUID } from "node:crypto";
import { DEFAULT_LIMITS, type PipelineEvent } from "@himyc/pipeline";
import {
  type ApiError,
  type CreateStoryRequest,
  EngineError,
  isEngineError,
  type JobEvent,
  type JobInfo,
  type JobStatus,
  type ModelChoice,
  type SourceRef,
} from "@himyc/schema";
import { changeOf, type Engine, type GenerateOptions, type PreparedChange } from "./engine";

export interface Job {
  readonly id: string;
  readonly input: string;
  readonly createdAt: string;
  status: JobStatus;
  storyId?: string;
  /** The change: as asked for, then as resolved. */
  source?: SourceRef;
  /** "bovi@85b44e2" and its subject, once the change is read. */
  change?: { label: string; subject?: string };
  /** The commit the change ends at, once read. */
  headSha?: string;
  /** The model and effort choice the run was started with. */
  models?: ModelChoice;
  /** The browser's request (runs started by the CLI have none); a retry starts from it. */
  readonly request?: CreateStoryRequest;
  readonly events: JobEvent[];
  readonly done: Promise<void>;
}

interface JobState extends Job {
  readonly listeners: Set<(e: JobEvent) => void>;
  readonly abort: AbortController;
  consent?: (accepted: boolean) => void;
}

/** An error as the API sends it; `details` pass through when they are a plain object. */
export function toApiError(e: unknown): ApiError {
  if (isEngineError(e)) {
    const d = e.details;
    const details =
      d &&
      typeof d === "object" &&
      !Array.isArray(d) &&
      Object.getPrototypeOf(d) === Object.prototype
        ? { details: d as Record<string, unknown> }
        : {};
    return { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}), ...details };
  }
  return { code: "INTERNAL", message: "Something went wrong inside the engine." };
}

const count = (n: number) => n.toLocaleString("en");

/**
 * The browser's words for an error of a run it started (the pipeline's and the
 * CLI's wording stays as it is): a change too big to tell names its size and
 * what to do, and a stopped run says who stopped it.
 */
export function forBrowser(e: unknown, stopped: boolean): unknown {
  if (isEngineError(e, "CHANGE_TOO_LARGE")) {
    const d = (e.details ?? {}) as { lines?: number; units?: number };
    const limit = DEFAULT_LIMITS.maxRelevantLines;
    const lines = typeof d.lines === "number" ? d.lines : undefined;
    const units = typeof d.units === "number" ? d.units : undefined;
    return new EngineError(
      "CHANGE_TOO_LARGE",
      lines !== undefined
        ? `This change has ${count(lines)} story-relevant lines${units !== undefined ? ` in ${count(units)} ${units === 1 ? "change" : "changes"}` : ""} — stories work best below ${count(limit)}.`
        : `This change is larger than stories work best with (${count(limit)} lines).`,
      {
        hint: "Telling it anyway takes longer and uses more of your plan. A smaller range of commits makes a tighter story.",
        details: {
          ...(lines !== undefined ? { lines } : {}),
          ...(units !== undefined ? { units } : {}),
          limit,
        },
      },
    );
  }
  // (a run stopped while it waited for consent keeps its "Not sent")
  if (stopped && !(isEngineError(e, "CANCELLED") && e.details))
    return new EngineError("CANCELLED", "Stopped by you.");
  return e;
}

export class JobRunner {
  private readonly jobs = new Map<string, JobState>();

  constructor(private readonly engine: Engine) {}

  /**
   * A request from the browser: resolve, ask for consent if needed, then
   * generate. `source` is the change `checkRequest` already resolved, if any.
   */
  start(req: CreateStoryRequest, source?: SourceRef): Job {
    const fields = {
      request: req,
      ...(source || req.source ? { source: source ?? req.source } : {}),
      ...(req.models ? { models: req.models } : {}),
    };
    return this.launch(req.input, fields, async (job) => {
      try {
        await this.run(job, req);
      } catch (e) {
        throw forBrowser(e, job.abort.signal.aborted);
      }
    });
  }

  /**
   * Starts a browser-started run again from its request: consent is remembered
   * per repository, and the stages already answered come from the cache.
   * `undefined` for an unknown job, `null` for one the CLI started or one still running.
   */
  retry(
    id: string,
    opts: { allowLarge?: boolean; cloneLarge?: boolean } = {},
  ): Job | null | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    if (!job.request || (job.status !== "done" && job.status !== "failed")) return null;
    const { allowLarge: _, cloneLarge: __, ...req } = job.request;
    const allowLarge = opts.allowLarge ?? job.request.allowLarge;
    const cloneLarge = opts.cloneLarge ?? job.request.cloneLarge;
    return this.start(
      {
        ...req,
        ...(allowLarge ? { allowLarge: true } : {}),
        ...(cloneLarge ? { cloneLarge: true } : {}),
      },
      job.source,
    );
  }

  /** Forgets a finished run (its card leaves the library). False while it runs. */
  dismiss(id: string): boolean | undefined {
    const job = this.jobs.get(id);
    if (!job) return undefined;
    if (job.status !== "done" && job.status !== "failed") return false;
    this.jobs.delete(id);
    return true;
  }

  private async run(job: JobState, req: CreateStoryRequest) {
    const prepared = await this.engine.prepare(
      job.source ?? req.input,
      (phase, detail) => this.emit(job, { type: "source", phase, ...(detail ? { detail } : {}) }),
      req.cloneLarge ? { allowLargeClone: true } : {},
    );
    this.resolved(job, prepared);
    const status = await this.engine.checkRunner();
    this.identify(job, this.engine.storyId(prepared, req.models));
    if (!this.engine.hasConsent(prepared)) {
      if (!req.consent) {
        job.status = "needs-consent";
        this.emit(job, {
          type: "consent",
          preview: this.engine.preview(prepared, status, req.investigation !== false, req.models),
        });
        const accepted = await new Promise<boolean>((resolve) => {
          job.consent = resolve;
          job.abort.signal.addEventListener("abort", () => resolve(false), { once: true });
        });
        job.consent = undefined;
        if (!accepted)
          throw new EngineError("CANCELLED", "Not sent — nothing left this computer.", {
            details: { declined: true },
          });
      }
      this.engine.recordConsent(prepared);
    }
    await this.generate(job, prepared, {
      ...(req.models ? { models: req.models } : {}),
      ...(req.investigation !== undefined ? { investigation: req.investigation } : {}),
      ...(req.allowLarge ? { allowLarge: true } : {}),
    });
  }

  /** The CLI path: the change is resolved and consent was given in the terminal. */
  startPrepared(
    prepared: PreparedChange,
    opts: Omit<GenerateOptions, "signal"> = {},
    input = prepared.repoKey,
  ): Job {
    const fields = { ...(opts.models ? { models: opts.models } : {}) };
    return this.launch(input, fields, async (job) => {
      this.resolved(job, prepared);
      this.identify(job, this.engine.storyId(prepared, opts.models));
      await this.generate(job, prepared, opts);
    });
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(): JobInfo[] {
    return [...this.jobs.values()].map(info);
  }

  /** The running (or consent-waiting) job that will produce this story. */
  forStory(storyId: string): Job | undefined {
    const live = [...this.jobs.values()].filter(
      (j) => j.storyId === storyId && j.status !== "done" && j.status !== "failed",
    );
    // one actually telling it comes before one left waiting for consent
    return live.findLast((j) => j.status !== "needs-consent") ?? live.at(-1);
  }

  consent(id: string, accepted: boolean): boolean {
    const job = this.jobs.get(id);
    if (!job?.consent) return false;
    job.consent(accepted);
    return true;
  }

  cancel(id: string): boolean {
    const job = this.jobs.get(id);
    if (!job || job.status === "done" || job.status === "failed") return false;
    job.abort.abort();
    return true;
  }

  cancelAll() {
    for (const j of this.jobs.values()) j.abort.abort();
  }

  /** Replays past events, then follows live ones. Returns an unsubscribe function. */
  subscribe(id: string, fn: (e: JobEvent) => void): () => void {
    const job = this.jobs.get(id);
    if (!job) return () => {};
    for (const e of job.events) fn(e);
    job.listeners.add(fn);
    return () => job.listeners.delete(fn);
  }

  private launch(
    input: string,
    fields: Pick<Job, "request" | "source" | "models">,
    body: (job: JobState) => Promise<void>,
  ): Job {
    let finish!: () => void;
    const job: JobState = {
      id: randomUUID(),
      input,
      createdAt: new Date().toISOString(),
      status: "preparing",
      ...fields,
      events: [],
      listeners: new Set(),
      abort: new AbortController(),
      done: new Promise<void>((r) => {
        finish = r;
      }),
    };
    this.jobs.set(job.id, job);
    queueMicrotask(() =>
      body(job)
        .catch((e: unknown) => {
          job.status = "failed";
          this.emit(job, { type: "error", error: toApiError(e) });
          // calls still running beside the one that failed would only spend the plan
          job.abort.abort();
        })
        .finally(finish),
    );
    return job;
  }

  private resolved(job: JobState, prepared: PreparedChange) {
    job.source = prepared.raw.source;
    job.change = changeOf(prepared);
    if (prepared.raw.meta.headSha) job.headSha = prepared.raw.meta.headSha;
  }

  private identify(job: JobState, storyId: string) {
    job.storyId = storyId;
    this.emit(job, { type: "story-id", storyId });
  }

  private async generate(job: JobState, prepared: PreparedChange, opts: GenerateOptions) {
    job.status = "running";
    const { story } = await this.engine.generate(prepared, {
      ...opts,
      signal: job.abort.signal,
      onEvent: (e) => {
        const converted = convert(e);
        if (converted) this.emit(job, converted);
        opts.onEvent?.(e);
      },
    });
    job.status = story.status === "failed" ? "failed" : "done";
    this.emit(job, { type: "done", storyId: story.id, status: story.status });
  }

  private emit(job: JobState, e: JobEvent) {
    // progress is frequent: late subscribers only need the latest per stage
    if (e.type === "progress") {
      const i = job.events.findIndex((x) => x.type === "progress" && x.stage === e.stage);
      if (i !== -1) job.events.splice(i, 1);
    }
    // a call changes often too: keep its latest state only
    if (e.type === "call") {
      const i = job.events.findIndex((x) => x.type === "call" && x.call.call === e.call.call);
      if (i !== -1) job.events.splice(i, 1);
    }
    job.events.push(e);
    for (const fn of job.listeners) fn(e);
  }
}

function info(j: Job): JobInfo {
  return {
    id: j.id,
    input: j.input,
    status: j.status,
    createdAt: j.createdAt,
    ...(j.storyId ? { storyId: j.storyId } : {}),
    ...(j.source ? { source: j.source } : {}),
    ...(j.models ? { models: j.models } : {}),
  };
}

function convert(e: PipelineEvent): JobEvent | null {
  switch (e.type) {
    case "stage":
      return {
        type: "stage",
        stage: e.stage,
        status: e.status,
        ...(e.detail ? { detail: e.detail } : {}),
      };
    case "tool": {
      const a = e.call.args as { path?: string; pattern?: string; name?: string };
      return {
        type: "tool",
        stage: e.stage,
        summary: `${e.call.tool.replace(/_/g, " ")} ${a.path ?? a.name ?? a.pattern ?? ""}`.trim(),
      };
    }
    case "partial":
      return {
        type: "partial",
        headline: e.story.headline,
        chapters: e.story.teachingOrder
          .map((id) => e.story.concepts.find((c) => c.id === id)?.title)
          .filter((t): t is string => !!t),
      };
    case "call":
      return { type: "call", call: e.call };
    case "progress":
      return {
        type: "progress",
        stage: e.stage,
        ...(e.fraction !== undefined ? { fraction: e.fraction } : {}),
        summary: e.summary,
        ...(e.activity ? { activity: e.activity } : {}),
        elapsedMs: e.elapsedMs,
        outputChars: e.outputChars,
        ...(e.model ? { model: e.model } : {}),
      };
    case "warning":
      return { type: "warning", code: e.code, message: e.message };
    default:
      return null;
  }
}
