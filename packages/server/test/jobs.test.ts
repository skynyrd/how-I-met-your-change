import type { PipelineEvent } from "@himyc/pipeline";
import { EngineError, type JobEvent } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { type Engine, JobRunner, type PreparedChange, toApiError } from "../src";
import { forBrowser } from "../src/jobs";

const prepared = {
  ref: { kind: "local-commit", repoPath: "/r", rev: "HEAD" },
  raw: {
    source: { kind: "local-commit", repoPath: "/r", rev: "HEAD" },
    meta: { title: "Add retries", headSha: "a".repeat(40), commits: [] },
  },
  inventory: {},
  repoKey: "/r",
} as unknown as PreparedChange;

/**
 * An Engine stand-in: `generate` emits the given pipeline events, then waits
 * until released (or the run is stopped).
 */
function stubEngine(opts: { events?: PipelineEvent[]; consent?: boolean; fail?: unknown } = {}) {
  let release!: () => void;
  const released = new Promise<void>((r) => {
    release = r;
  });
  let consented = opts.consent ?? true;
  const generated: { signal?: AbortSignal }[] = [];
  const engine = {
    prepare: async () => prepared,
    checkRunner: async () => ({ available: true, authenticated: true, detail: "" }),
    storyId: () => "0123456789abcdef",
    hasConsent: () => consented,
    recordConsent: () => {
      consented = true;
    },
    preview: () => ({ fake: "preview" }),
    generate: async (
      _p: unknown,
      o: { signal: AbortSignal; onEvent: (e: PipelineEvent) => void },
    ) => {
      generated.push({ signal: o.signal });
      for (const e of opts.events ?? []) o.onEvent(e);
      if (opts.fail) throw opts.fail;
      await Promise.race([
        released,
        new Promise<void>((_, reject) =>
          o.signal.addEventListener(
            "abort",
            () => reject(new EngineError("CANCELLED", "Cancelled")),
            {
              once: true,
            },
          ),
        ),
      ]);
      return { story: { id: "0123456789abcdef", status: "complete" } };
    },
  } as unknown as Engine;
  return { engine, release, generated };
}

const progress = (stage: string, summary: string): PipelineEvent =>
  ({ type: "progress", stage, summary, elapsedMs: 1, outputChars: 0 }) as PipelineEvent;
const call = (name: string, state: string): PipelineEvent =>
  ({
    type: "call",
    call: { call: name, stage: "triage", state, model: "opus", elapsedMs: 1 },
  }) as PipelineEvent;

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("JobRunner (CLI-started runs)", () => {
  it("keeps only the latest progress per stage and the latest state per call", async () => {
    const { engine, release } = stubEngine({
      events: [
        progress("triage", "1 of 3"),
        progress("structure", "thinking"),
        progress("triage", "2 of 3"),
        call("triage:1", "running"),
        call("triage:2", "running"),
        call("triage:1", "done"),
        { type: "warning", code: "BINARY_SKIPPED", message: "skipped logo.png" },
      ],
    });
    const jobs = new JobRunner(engine);
    const job = jobs.startPrepared(prepared);
    await tick();
    release();
    await job.done;
    const types = job.events.map((e) =>
      e.type === "progress"
        ? `progress:${e.stage}:${e.summary}`
        : e.type === "call"
          ? `call:${e.call.call}:${e.call.state}`
          : e.type,
    );
    expect(types).toEqual([
      "story-id",
      "progress:structure:thinking",
      "progress:triage:2 of 3",
      "call:triage:2:running",
      "call:triage:1:done",
      "warning",
      "done",
    ]);
    expect(job.events).toContainEqual({
      type: "warning",
      code: "BINARY_SKIPPED",
      message: "skipped logo.png",
    });
    expect(job.status).toBe("done");
  });

  it("delivers every event live, even the ones a late subscriber won't see replayed", async () => {
    const { engine, release } = stubEngine({
      events: [progress("triage", "a"), progress("triage", "b")],
    });
    const jobs = new JobRunner(engine);
    const job = jobs.startPrepared(prepared);
    const live: JobEvent[] = [];
    jobs.subscribe(job.id, (e) => live.push(e));
    await tick();
    release();
    await job.done;
    expect(live.filter((e) => e.type === "progress")).toHaveLength(2);
    const late: JobEvent[] = [];
    jobs.subscribe(job.id, (e) => late.push(e));
    expect(late.filter((e) => e.type === "progress")).toHaveLength(1);
  });

  it("cancels a running job: the pipeline's signal aborts and the job fails as cancelled", async () => {
    const { engine, generated } = stubEngine();
    const jobs = new JobRunner(engine);
    const job = jobs.startPrepared(prepared);
    await tick();
    expect(jobs.cancel(job.id)).toBe(true);
    await job.done;
    expect(generated[0]!.signal!.aborted).toBe(true);
    expect(job.status).toBe("failed");
    expect(job.events.at(-1)).toMatchObject({ type: "error", error: { code: "CANCELLED" } });
    // nothing left to stop
    expect(jobs.cancel(job.id)).toBe(false);
    expect(jobs.cancel("no-such-job")).toBe(false);
  });

  it("stops every run on cancelAll", async () => {
    const { engine } = stubEngine();
    const jobs = new JobRunner(engine);
    const a = jobs.startPrepared(prepared);
    const b = jobs.startPrepared(prepared);
    await tick();
    jobs.cancelAll();
    await Promise.all([a.done, b.done]);
    expect([a.status, b.status]).toEqual(["failed", "failed"]);
  });

  it("does not let a CLI run be retried, and forgets only finished runs", async () => {
    const { engine, release } = stubEngine();
    const jobs = new JobRunner(engine);
    const job = jobs.startPrepared(prepared);
    await tick();
    expect(jobs.dismiss(job.id)).toBe(false);
    expect(jobs.retry(job.id)).toBeNull();
    release();
    await job.done;
    expect(jobs.retry(job.id)).toBeNull(); // no browser request to start from
    expect(jobs.retry("no-such-job")).toBeUndefined();
    expect(jobs.dismiss(job.id)).toBe(true);
    expect(jobs.get(job.id)).toBeUndefined();
    expect(jobs.dismiss(job.id)).toBeUndefined();
  });

  it("aborts the rest of a run when generation fails", async () => {
    const { engine, generated } = stubEngine({ fail: new Error("disk exploded at /secret/path") });
    const jobs = new JobRunner(engine);
    const job = jobs.startPrepared(prepared);
    await job.done;
    expect(generated[0]!.signal!.aborted).toBe(true);
    expect(job.events.at(-1)).toEqual({
      type: "error",
      error: { code: "INTERNAL", message: "Something went wrong inside the engine." },
    });
  });
});

describe("JobRunner (browser-started runs)", () => {
  it("waits for consent, then records it and generates", async () => {
    const { engine, release } = stubEngine({ consent: false });
    const jobs = new JobRunner(engine);
    const job = jobs.start({ input: "." });
    await tick();
    expect(job.status).toBe("needs-consent");
    expect(job.events.map((e) => e.type)).toEqual(["story-id", "consent"]);
    expect(jobs.consent(job.id, true)).toBe(true);
    await tick();
    expect(job.status).toBe("running");
    expect(jobs.consent(job.id, false)).toBe(false); // asked once
    release();
    await job.done;
    expect(job.status).toBe("done");
  });

  it("keeps 'Not sent' when a run waiting for consent is stopped", async () => {
    const { engine, generated } = stubEngine({ consent: false });
    const jobs = new JobRunner(engine);
    const job = jobs.start({ input: "." });
    await tick();
    jobs.cancel(job.id);
    await job.done;
    expect(generated).toEqual([]);
    expect(job.events.at(-1)).toMatchObject({
      type: "error",
      error: {
        code: "CANCELLED",
        message: "Not sent — nothing left this computer.",
        details: { declined: true },
      },
    });
  });

  it("says who stopped a run that was already telling the story", async () => {
    const { engine } = stubEngine();
    const jobs = new JobRunner(engine);
    const job = jobs.start({ input: "." });
    await tick();
    jobs.cancel(job.id);
    await job.done;
    expect(job.events.at(-1)).toEqual({
      type: "error",
      error: { code: "CANCELLED", message: "Stopped by you." },
    });
  });

  it("prefers the run that is telling a story over one waiting for consent", async () => {
    const waiting = stubEngine({ consent: false });
    const jobs = new JobRunner(waiting.engine);
    const a = jobs.start({ input: "." });
    await tick();
    expect(jobs.forStory("0123456789abcdef")?.id).toBe(a.id);
    const running = jobs.startPrepared(prepared);
    await tick();
    expect(jobs.forStory("0123456789abcdef")?.id).toBe(running.id);
    jobs.cancelAll();
    await Promise.all([a.done, running.done]);
    expect(jobs.forStory("0123456789abcdef")).toBeUndefined();
  });

  it("retries a finished browser run with its request, keeping 'tell it anyway'", async () => {
    const { engine, release } = stubEngine();
    const jobs = new JobRunner(engine);
    const first = jobs.start({ input: ".", allowLarge: true });
    await tick();
    release();
    await first.done;
    const again = jobs.retry(first.id)!;
    expect(again.id).not.toBe(first.id);
    expect(again.request).toMatchObject({ input: ".", allowLarge: true });
    const cloned = jobs.retry(first.id, { allowLarge: false, cloneLarge: true })!;
    expect(cloned.request).toEqual({ input: ".", cloneLarge: true });
    jobs.cancelAll();
  });
});

describe("errors for the browser", () => {
  it("names the size of a change that is too big", () => {
    const e = forBrowser(
      new EngineError("CHANGE_TOO_LARGE", "too big", { details: { lines: 12_345, units: 1 } }),
      false,
    ) as EngineError;
    expect(e.message).toMatch(/^This change has 12,345 story-relevant lines in 1 change — /);
    expect(e.details).toMatchObject({ lines: 12_345, units: 1, limit: expect.any(Number) });
    const vague = forBrowser(new EngineError("CHANGE_TOO_LARGE", "too big"), false) as EngineError;
    expect(vague.message).toMatch(/^This change is larger than stories work best with/);
    expect(vague.details).not.toHaveProperty("lines");
  });

  it("passes other errors through unless the run was stopped", () => {
    const e = new EngineError("GIT_FAILED", "x");
    expect(forBrowser(e, false)).toBe(e);
    expect(forBrowser(e, true)).toMatchObject({ code: "CANCELLED", message: "Stopped by you." });
  });

  it("passes only plain-object details to the API", () => {
    expect(toApiError(new EngineError("GIT_FAILED", "m", { details: { exitCode: 1 } }))).toEqual({
      code: "GIT_FAILED",
      message: "m",
      details: { exitCode: 1 },
    });
    for (const details of [[1, 2], new Map([["a", 1]]), new Error("inner"), "text"])
      expect(toApiError(new EngineError("GIT_FAILED", "m", { details } as never))).toEqual({
        code: "GIT_FAILED",
        message: "m",
      });
    expect(toApiError("thrown string")).toEqual({
      code: "INTERNAL",
      message: "Something went wrong inside the engine.",
    });
  });
});
