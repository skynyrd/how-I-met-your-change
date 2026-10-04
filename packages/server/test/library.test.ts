import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRunner } from "@himyc/models";
import {
  ChangeStory,
  DiffBundle,
  type JobEvent,
  type LibraryItem,
  type ModelChoice,
  type SourceRef,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { describe, expect, it } from "vitest";
import { createApp, Engine, type JobRunner } from "../src";

const TOKEN = "test-token-0123456789";
const PORT = 4322;

const fixture = JSON.parse(
  readFileSync(new URL("../../fixtures/data/retry-idempotency.json", import.meta.url), "utf8"),
) as { story: unknown; bundle: unknown };

function saved(store: Store, id: string, generatedAt: string) {
  const story = ChangeStory.parse(fixture.story);
  story.id = id;
  story.provenance.generatedAt = generatedAt;
  store.saveStory(story, DiffBundle.parse(fixture.bundle));
}

/** Just enough of a JobRunner: two stories being told, one of them a re-run. */
function jobs(
  running: {
    id: string;
    storyId?: string;
    input: string;
    events?: JobEvent[];
    status?: "running" | "failed" | "done";
    createdAt?: string;
    source?: SourceRef;
    headSha?: string;
    models?: ModelChoice;
  }[],
) {
  const all = running.map((j) => ({
    status: "running" as const,
    createdAt: "2026-10-04T10:00:00Z",
    ...j,
    events: j.events ?? [],
  }));
  return {
    list: () => all,
    get: (id: string) => all.find((j) => j.id === id),
    forStory: (id: string) => all.find((j) => j.storyId === id),
  } as unknown as JobRunner;
}

function app(running: Parameters<typeof jobs>[0] = []) {
  const store = new Store(mkdtempSync(join(tmpdir(), "himyc-srv-lib-")));
  saved(store, "00000000000000a1", "2026-10-01T00:00:00Z");
  saved(store, "00000000000000a2", "2026-10-02T00:00:00Z");
  const engine = new Engine({ store, runner: new FakeRunner(() => ({ value: {} })) });
  return createApp({ engine, jobs: jobs(running), token: TOKEN, port: () => PORT });
}

const req = (path: string, init: RequestInit = {}, auth = true) =>
  new Request(`http://127.0.0.1:${PORT}${path}`, {
    ...init,
    headers: { host: `127.0.0.1:${PORT}`, ...(auth ? { authorization: `Bearer ${TOKEN}` } : {}) },
  });

describe("the library API (Epic 16)", () => {
  it("lists cards with repository, change, models and counts", async () => {
    const res = await app().request(req("/api/stories"));
    expect(res.status).toBe(200);
    const list = (await res.json()) as LibraryItem[];
    expect(list.map((s) => s.id)).toEqual(["00000000000000a2", "00000000000000a1"]);
    expect(list[0]).toMatchObject({
      repo: { name: "acme/shop", kind: "github" },
      sourceKind: "pr",
      sourceLabel: "PR #482",
      changedAt: "2026-09-23T08:40:00Z",
      status: "complete",
      files: 11,
      steps: 8,
      warnings: 0,
      models: [{ label: "Hand-written" }],
    });
  });

  it("shows the stories being told first", async () => {
    const list = (await (
      await app([
        { id: "job-1", storyId: "00000000000000a1", input: "acme/shop#482" },
        {
          id: "job-2",
          storyId: "00000000000000b1",
          input: "/Users/me/code/bovi",
          events: [
            { type: "partial", headline: "Lunch orders wait for the kitchen.", chapters: [] },
          ],
        },
      ]).request(req("/api/stories"))
    ).json()) as LibraryItem[];
    // a story told again moves up with the new ones, newest first
    expect(list.map((s) => [s.id, s.status, s.jobId])).toEqual([
      ["00000000000000b1", "running", "job-2"],
      ["00000000000000a1", "running", "job-1"],
      ["00000000000000a2", "complete", undefined],
    ]);
    expect(list[0]).toMatchObject({
      title: "Lunch orders wait for the kitchen.",
      repo: { name: "bovi", kind: "local" },
    });
  });

  it("keeps a run that failed without a story, not a cancelled one", async () => {
    const error = (code: string): JobEvent => ({ type: "error", error: { code, message: code } });
    const list = (await (
      await app([
        {
          id: "job-1",
          storyId: "00000000000000c1",
          input: "/Users/me/bovi",
          status: "failed",
          events: [error("RUNNER")],
        },
        {
          id: "job-2",
          storyId: "00000000000000c2",
          input: "/Users/me/bovi",
          status: "failed",
          events: [error("CANCELLED")],
        },
        // a mistyped path: the run never got to a story
        { id: "job-3", input: "/Users/me/bovvi", status: "failed", events: [error("INPUT")] },
        { id: "job-4", input: "/Users/me/bovi", status: "done" },
        // a re-run that failed leaves the saved story as it was
        {
          id: "job-5",
          storyId: "00000000000000a1",
          input: "acme/shop#482",
          status: "failed",
          events: [error("RUNNER")],
        },
      ]).request(req("/api/stories"))
    ).json()) as LibraryItem[];
    expect(list.map((s) => [s.id, s.status, s.jobId])).toEqual([
      ["00000000000000c1", "failed", "job-1"],
      ["00000000000000a2", "complete", undefined],
      ["00000000000000a1", "complete", undefined],
    ]);
    expect(list[0]!.title).toBe("A story about bovi could not be told");
    expect(list[0]!.waitingForSize).toBeUndefined();
  });

  it("titles a change stopped for its size as a decision, not a fault", async () => {
    const list = (await (
      await app([
        {
          id: "job-1",
          storyId: "00000000000000e1",
          input: "/Users/me/bovi",
          status: "failed",
          events: [
            { type: "error", error: { code: "CHANGE_TOO_LARGE", message: "This change has…" } },
          ],
        },
      ]).request(req("/api/stories"))
    ).json()) as LibraryItem[];
    expect(list[0]).toMatchObject({ status: "failed", jobId: "job-1", waitingForSize: true });
    expect(list[0]!.title).toBe("A big change in bovi waits for your OK");
  });

  it("gives runs the repository, the change and the models, and sorts failed ones by time", async () => {
    const error: JobEvent = { type: "error", error: { code: "RUNNER", message: "x" } };
    const list = (await (
      await app([
        {
          id: "job-1",
          storyId: "00000000000000d1",
          input: "bovi@HEAD",
          status: "failed",
          events: [error],
          // an older run that failed: it sorts among the stories by its time
          createdAt: "2026-10-01T12:00:00Z",
          source: { kind: "local-commit", repoPath: "/Users/me/code/bovi", rev: "HEAD" },
          headSha: "85b44e2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
        {
          id: "job-2",
          storyId: "00000000000000d2",
          input: "label of a browsed range",
          source: {
            kind: "local-range",
            repoPath: "/Users/me/code/app",
            base: "main",
            head: "feature",
            mergeBase: true,
          },
          models: { main: { model: "claude-sonnet-5-5", effort: "high" } },
        },
      ]).request(req("/api/stories"))
    ).json()) as LibraryItem[];
    expect(list.map((s) => [s.id, s.status])).toEqual([
      ["00000000000000d2", "running"],
      ["00000000000000a2", "complete"],
      ["00000000000000d1", "failed"],
      ["00000000000000a1", "complete"],
    ]);
    expect(list[0]).toMatchObject({
      repo: { name: "app", full: "/Users/me/code/app", kind: "local" },
      sourceKind: "branch",
      sourceLabel: "branch feature",
      models: [
        { model: "claude-sonnet-5-5", label: "Sonnet 5.5", efforts: ["high"], stages: 0 },
        { model: "haiku", label: "Haiku 4.5", stages: 0 },
      ],
    });
    expect(list[2]).toMatchObject({
      repo: { name: "bovi" },
      sourceLabel: "commit 85b44e2",
      models: [{ label: "Opus 5.5" }, { label: "Haiku 4.5" }],
    });
  });

  it("lets a newer run of the same story speak for a failed or a waiting one", async () => {
    const error: JobEvent = {
      type: "error",
      error: { code: "CHANGE_TOO_LARGE", message: "big" },
    };
    const list = (await (
      await app([
        {
          id: "job-1",
          storyId: "00000000000000e1",
          input: "/x/big",
          status: "failed",
          events: [error],
        },
        { id: "job-2", storyId: "00000000000000e2", input: "/x/other", status: "running" },
        { id: "job-3", storyId: "00000000000000e2", input: "/x/other", status: "running" },
        // "Tell it anyway": the retry of job-1
        { id: "job-4", storyId: "00000000000000e1", input: "/x/big", status: "running" },
      ]).request(req("/api/stories"))
    ).json()) as LibraryItem[];
    expect(list.filter((s) => s.jobId).map((s) => s.jobId)).toEqual(["job-4", "job-3", "job-2"]);
  });

  it("deletes a story only with the launch token, and not while it is being told", async () => {
    const a = app([{ id: "job-1", storyId: "00000000000000a1", input: "x" }]);
    expect(
      (await a.request(req("/api/stories/00000000000000a2", { method: "DELETE" }, false))).status,
    ).toBe(401);
    expect(
      (
        await a.request(
          new Request(`http://127.0.0.1:${PORT}/api/stories/00000000000000a2`, {
            method: "DELETE",
            headers: {
              host: `127.0.0.1:${PORT}`,
              authorization: `Bearer ${TOKEN}`,
              origin: "https://evil.example",
            },
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (await a.request(req("/api/stories/00000000000000a1", { method: "DELETE" }))).status,
    ).toBe(409);
    expect(
      (await a.request(req("/api/stories/00000000000000a2", { method: "DELETE" }))).status,
    ).toBe(204);
    expect((await a.request(req("/api/stories/00000000000000a2"))).status).toBe(404);
    const list = (await (await a.request(req("/api/stories"))).json()) as LibraryItem[];
    expect(list.map((s) => s.id)).toEqual(["00000000000000a1"]);
  });
});
