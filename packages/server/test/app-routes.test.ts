import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildEnvelope, renderExportHtml } from "@himyc/export";
import { FakeRunner } from "@himyc/models";
import {
  ChangeStory,
  DiffBundle,
  EngineError,
  EXPORT_GENERATOR_META,
  EXPORT_TEMPLATE_SLOTS,
  type ExportPageList,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterAll, describe, expect, it } from "vitest";
import { createApp, Engine, JobRunner, type PreparedChange } from "../src";

const TOKEN = "test-token-0123456789";
const PORT = 4329;
const STORY = "0123456789abcdef";
const fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
);

const temps: string[] = [];
const temp = (prefix: string) => {
  const d = mkdtempSync(join(tmpdir(), prefix));
  temps.push(d);
  return d;
};
afterAll(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

/** JobRunner over an engine stand-in whose runs never finish until stopped. */
function stalledJobs(consent: boolean) {
  const prepared = {
    ref: { kind: "local-commit", repoPath: "/r", rev: "HEAD" },
    raw: { source: { kind: "local-commit", repoPath: "/r", rev: "HEAD" }, meta: { commits: [] } },
    repoKey: "/r",
  } as unknown as PreparedChange;
  const stub = {
    prepare: async () => prepared,
    checkRunner: async () => ({ available: true, authenticated: true, detail: "" }),
    storyId: () => STORY,
    hasConsent: () => consent,
    recordConsent: () => {},
    preview: () => ({}),
    generate: (_p: unknown, o: { signal: AbortSignal }) =>
      new Promise((_, reject) =>
        o.signal.addEventListener("abort", () => reject(new EngineError("CANCELLED", "x"))),
      ),
  } as unknown as Engine;
  return { jobs: new JobRunner(stub), prepared };
}

function setup(opts: { jobs?: JobRunner; openFile?: (p: string) => Promise<void> } = {}) {
  const store = new Store(temp("himyc-routes-"));
  const engine = new Engine({ store, runner: new FakeRunner(() => ({ text: "" })) });
  const app = createApp({
    engine,
    jobs: opts.jobs ?? new JobRunner(engine),
    token: TOKEN,
    port: () => PORT,
    ...(opts.openFile ? { openFile: opts.openFile } : {}),
  });
  const call = async (
    path: string,
    init: { method?: string; body?: unknown; raw?: string } = {},
  ) => {
    const body = init.raw ?? (init.body !== undefined ? JSON.stringify(init.body) : undefined);
    const res = await app.request(
      new Request(`http://127.0.0.1:${PORT}${path}`, {
        method: init.method ?? "GET",
        headers: {
          host: `127.0.0.1:${PORT}`,
          authorization: `Bearer ${TOKEN}`,
          "content-type": "application/json",
        },
        ...(body !== undefined ? { body } : {}),
      }),
    );
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : undefined };
  };
  const saveStory = () => {
    const story = ChangeStory.parse({ ...fixture.story, id: STORY });
    store.saveStory(story, DiffBundle.parse(fixture.bundle));
  };
  return { store, engine, call, saveStory };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("settings", () => {
  it("refuses a malformed body", async () => {
    const { call } = setup();
    expect((await call("/api/settings", { method: "PUT", raw: "{nope" })).status).toBe(400);
    const r = await call("/api/settings", { method: "PUT", body: { explainTests: "yes" } });
    expect(r).toMatchObject({ status: 400, json: { code: "INPUT_INVALID" } });
  });

  it("saves the test-code choice", async () => {
    const { call, store } = setup();
    expect(
      (await call("/api/settings", { method: "PUT", body: { explainTests: true } })).status,
    ).toBe(200);
    expect(store.explainTests()).toBe(true);
  });
});

describe("stories while they are being told", () => {
  it("answers 202 with the job for a story being told, and refuses to delete it", async () => {
    const { jobs } = stalledJobs(true);
    const { call, saveStory, store } = setup({ jobs });
    saveStory();
    const job = jobs.start({ input: "." });
    await tick();
    expect(await call(`/api/stories/${STORY}`)).toEqual({
      status: 202,
      json: { status: "running", jobId: job.id },
    });
    const del = await call(`/api/stories/${STORY}`, { method: "DELETE" });
    expect(del).toMatchObject({ status: 409, json: { code: "CONFLICT" } });
    expect(store.loadStory(STORY)).toBeDefined();
    jobs.cancelAll();
    await job.done;
  });

  it("shows the story already told while a new run only waits for consent", async () => {
    const { jobs } = stalledJobs(false);
    const { call, saveStory } = setup({ jobs });
    saveStory();
    const job = jobs.start({ input: "." });
    await tick();
    expect(job.status).toBe("needs-consent");
    const r = await call(`/api/stories/${STORY}`);
    expect(r.status).toBe(200);
    expect(r.json.story.id).toBe(STORY);
    jobs.cancelAll();
    await job.done;
  });

  it("deletes a story that is not being told", async () => {
    const { call, saveStory, store } = setup();
    saveStory();
    expect((await call(`/api/stories/${STORY}`, { method: "DELETE" })).status).toBe(204);
    expect(store.loadStory(STORY)).toBeUndefined();
    expect((await call(`/api/stories/${STORY}`)).status).toBe(404);
    expect((await call("/api/stories/not-an-id", { method: "DELETE" })).status).toBe(404);
  });
});

describe("job routes", () => {
  const unknown = "00000000-0000-0000-0000-000000000000";

  it("404s unknown and malformed job ids", async () => {
    const { call } = setup();
    for (const id of [unknown, "..%2F..%2Fetc", "x"]) {
      expect((await call(`/api/jobs/${id}`)).status).toBe(404);
      expect((await call(`/api/jobs/${id}/events`)).status).toBe(404);
    }
    expect((await call(`/api/jobs/${unknown}`, { method: "DELETE" })).status).toBe(404);
    expect((await call(`/api/jobs/${unknown}/retry`, { method: "POST", body: {} })).status).toBe(
      404,
    );
  });

  it("validates consent and retry bodies", async () => {
    const { call } = setup();
    expect(
      (await call(`/api/jobs/${unknown}/consent`, { method: "POST", body: { accept: "yes" } }))
        .status,
    ).toBe(400);
    expect(
      (await call(`/api/jobs/${unknown}/retry`, { method: "POST", body: { allowLarge: 1 } }))
        .status,
    ).toBe(400);
  });

  it("refuses consent, cancel and dismissal at the wrong moment", async () => {
    const { jobs } = stalledJobs(true);
    const { call } = setup({ jobs });
    const job = jobs.start({ input: "." });
    await tick();
    expect(job.status).toBe("running");
    expect(
      await call(`/api/jobs/${job.id}/consent`, { method: "POST", body: { accept: true } }),
    ).toMatchObject({ status: 409, json: { message: "This job isn't waiting for consent" } });
    expect((await call(`/api/jobs/${job.id}`, { method: "DELETE" })).status).toBe(409);
    expect((await call(`/api/jobs/${job.id}/retry`, { method: "POST", body: {} })).status).toBe(
      409,
    );
    expect((await call(`/api/jobs/${job.id}/cancel`, { method: "POST" })).status).toBe(204);
    await job.done;
    expect((await call(`/api/jobs/${job.id}/cancel`, { method: "POST" })).status).toBe(409);
    const info = await call(`/api/jobs/${job.id}`);
    expect(info.json).toMatchObject({ id: job.id, status: "failed", retryable: true });
    expect((await call(`/api/jobs/${job.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await call("/api/jobs")).json).toEqual([]);
  });
});

describe("locating a GitHub change locally", () => {
  const pr = { kind: "github-pr", host: "github.com", owner: "o", repo: "r", number: 1 };

  it("refuses a malformed body and a source that isn't on GitHub", async () => {
    const { call } = setup();
    expect((await call("/api/locate", { method: "POST", body: { folder: "/x" } })).status).toBe(
      400,
    );
    const local = await call("/api/locate", {
      method: "POST",
      body: { source: { kind: "local-commit", repoPath: "/x", rev: "HEAD" }, folder: "/x" },
    });
    expect(local).toMatchObject({ status: 400, json: { code: "INPUT_INVALID" } });
  });

  it("answers 404 for a folder that is missing or not a repository (before any network)", async () => {
    const { call } = setup();
    const plain = temp("himyc-locate-");
    for (const folder of [join(plain, "missing"), plain]) {
      const r = await call("/api/locate", { method: "POST", body: { source: pr, folder } });
      expect(r).toMatchObject({ status: 404, json: { code: "SOURCE_NOT_FOUND" } });
    }
  });
});

describe("opening an exported page", () => {
  it("says so when the system can't open it", async () => {
    const folder = temp("himyc-open-");
    const TEMPLATE = `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head>${EXPORT_GENERATOR_META}<title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`;
    const story = ChangeStory.parse({ ...fixture.story, id: STORY });
    writeFileSync(
      join(folder, "s.html"),
      renderExportHtml(
        TEMPLATE,
        buildEnvelope({ story, bundle: DiffBundle.parse(fixture.bundle), exportedBy: "engine" }),
        {},
      ),
    );
    const { call } = setup({
      openFile: async () => {
        throw new Error("xdg-open: no method available");
      },
    });
    await call("/api/settings", { method: "PUT", body: { exportFolders: [folder] } });
    const [page] = ((await call("/api/pages")).json as ExportPageList).pages;
    const r = await call(`/api/pages/${page!.id}/open`, { method: "POST" });
    expect(r).toEqual({
      status: 500,
      json: {
        code: "OPEN_FAILED",
        message: "The page could not be opened: xdg-open: no method available",
        hint: "Open the file from its folder instead.",
      },
    });
  });
});

describe("errors from the engine", () => {
  it("maps SOURCE_NOT_FOUND to 404 and INPUT_INVALID to 400", async () => {
    const { call } = setup();
    const plain = temp("himyc-norepo-");
    expect(await call(`/api/repo?path=${encodeURIComponent(plain)}`)).toMatchObject({
      status: 404,
      json: { code: "SOURCE_NOT_FOUND" },
    });
    expect(await call("/api/repo?path=relative/path")).toMatchObject({
      status: 400,
      json: { code: "INPUT_INVALID", message: "Use an absolute path" },
    });
    expect(await call(`/api/repo/rev?path=${encodeURIComponent(plain)}`)).toMatchObject({
      status: 400,
      json: { code: "INPUT_INVALID" },
    });
  });

  it("answers unknown endpoints and malformed ids with 404 JSON", async () => {
    const { call } = setup();
    expect(await call("/api/nope")).toMatchObject({ status: 404, json: { code: "NOT_FOUND" } });
    expect((await call("/api/stories/XYZ/questions")).status).toBe(404);
    expect(
      (await call("/api/stories/XYZ/questions", { method: "POST", body: { question: "q" } }))
        .status,
    ).toBe(404);
    expect((await call("/api/answers/not-a-uuid/events")).status).toBe(404);
    expect((await call("/api/answers/00000000-0000-0000-0000-000000000000/events")).status).toBe(
      404,
    );
  });
});
