// One analysis job per story request: in memory, cancellable, replayable events (Epic 02).
import { randomUUID } from "node:crypto";
import type { PipelineEvent } from "@himyc/pipeline";
import {
  type ApiError,
  type CreateStoryRequest,
  EngineError,
  isEngineError,
  type JobEvent,
  type JobInfo,
  type JobStatus,
} from "@himyc/schema";
import type { Engine, GenerateOptions, PreparedChange } from "./engine";

export interface Job {
  readonly id: string;
  readonly input: string;
  readonly createdAt: string;
  status: JobStatus;
  storyId?: string;
  readonly events: JobEvent[];
  readonly done: Promise<void>;
}

interface JobState extends Job {
  readonly listeners: Set<(e: JobEvent) => void>;
  readonly abort: AbortController;
  consent?: (accepted: boolean) => void;
}

export function toApiError(e: unknown): ApiError {
  if (isEngineError(e))
    return { code: e.code, message: e.message, ...(e.hint ? { hint: e.hint } : {}) };
  return { code: "INTERNAL", message: "Something went wrong inside the engine." };
}

export class JobRunner {
  private readonly jobs = new Map<string, JobState>();

  constructor(private readonly engine: Engine) {}

  /** A request from the UI: resolve, ask for consent if needed, then generate. */
  start(req: CreateStoryRequest): Job {
    return this.launch(req.input, async (job) => {
      const prepared = await this.engine.prepare(req.source ?? req.input, (phase, detail) =>
        this.emit(job, { type: "source", phase, ...(detail ? { detail } : {}) }),
      );
      const status = await this.engine.checkRunner();
      this.identify(job, this.engine.storyId(prepared, req.models));
      if (!this.engine.hasConsent(prepared)) {
        if (!req.consent) {
          job.status = "needs-consent";
          this.emit(job, {
            type: "consent",
            preview: this.engine.preview(prepared, status, req.investigation !== false),
          });
          const accepted = await new Promise<boolean>((resolve) => {
            job.consent = resolve;
            job.abort.signal.addEventListener("abort", () => resolve(false), { once: true });
          });
          job.consent = undefined;
          if (!accepted) throw new EngineError("CANCELLED", "Cancelled. Nothing was sent.");
        }
        this.engine.recordConsent(prepared);
      }
      await this.generate(job, prepared, {
        ...(req.models ? { models: req.models } : {}),
        ...(req.investigation !== undefined ? { investigation: req.investigation } : {}),
        ...(req.allowLarge ? { allowLarge: true } : {}),
      });
    });
  }

  /** The CLI path: the change is resolved and consent was given in the terminal. */
  startPrepared(
    prepared: PreparedChange,
    opts: Omit<GenerateOptions, "signal"> = {},
    input = prepared.repoKey,
  ): Job {
    return this.launch(input, async (job) => {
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
    return [...this.jobs.values()].find(
      (j) => j.storyId === storyId && j.status !== "done" && j.status !== "failed",
    );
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

  private launch(input: string, body: (job: JobState) => Promise<void>): Job {
    let finish!: () => void;
    const job: JobState = {
      id: randomUUID(),
      input,
      createdAt: new Date().toISOString(),
      status: "preparing",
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
        })
        .finally(finish),
    );
    return job;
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
