import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { FixtureRepo, SMART_FAKE_CLAUDE } from "@himyc/fixtures";
import { ClaudeCodeRunner, FakeRunner } from "@himyc/models";
import {
  type ApiError,
  ChangeStory,
  DiffBundle,
  type DirListing,
  type JobEvent,
  type LibraryItem,
  type SettingsResponse,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, Engine, JobRunner, type RunningServer, startServer } from "../src";
import { checkRequest, cwdRepo } from "../src/check";

const TOKEN = "test-token-0123456789";
const PORT = 4321;

function app(webRoot?: string) {
  const engine = new Engine({
    store: new Store(mkdtempSync(join(tmpdir(), "himyc-srv-"))),
    runner: new FakeRunner(() => ({ value: {} })),
  });
  return createApp({
    engine,
    jobs: new JobRunner(engine),
    token: TOKEN,
    port: () => PORT,
    ...(webRoot ? { webRoot } : {}),
  });
}

const req = (path: string, headers: Record<string, string> = {}, init: RequestInit = {}) =>
  new Request(`http://127.0.0.1:${PORT}${path}`, {
    ...init,
    headers: { host: `127.0.0.1:${PORT}`, authorization: `Bearer ${TOKEN}`, ...headers },
  });

describe("local server hardening (Epic 13)", () => {
  const a = app();

  it("accepts the token on loopback", async () => {
    const r = await a.request(req("/api/health"));
    expect(r.status).toBe(200);
    expect(r.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });

  it("refuses requests without the right token", async () => {
    expect((await a.request(req("/api/stories", { authorization: "" }))).status).toBe(401);
    expect((await a.request(req("/api/stories", { authorization: "Bearer nope" }))).status).toBe(
      401,
    );
  });

  it("refuses a rebinding Host", async () => {
    expect((await a.request(req("/api/health", { host: "evil.example" }))).status).toBe(403);
    expect((await a.request(req("/api/health", { host: "127.0.0.1:9999" }))).status).toBe(403);
    expect((await a.request(req("/api/health", { host: `localhost:${PORT}` }))).status).toBe(200);
  });

  it("refuses cross-origin and cross-site requests", async () => {
    const post = { method: "POST", body: JSON.stringify({ input: "." }) };
    expect(
      (await a.request(req("/api/stories", { origin: "https://evil.example" }, post))).status,
    ).toBe(403);
    expect((await a.request(req("/api/health", { "sec-fetch-site": "cross-site" }))).status).toBe(
      403,
    );
    expect(
      (await a.request(req("/api/health", { origin: `http://127.0.0.1:${PORT}` }))).status,
    ).toBe(200);
  });

  it("never touches the file system with an unexpected story id", async () => {
    for (const id of ["..", "..%2F..%2Fsettings", "ABCDEF0123456789", "x".repeat(16)])
      expect((await a.request(req(`/api/stories/${id}`))).status).toBe(404);
  });

  it("validates request bodies", async () => {
    const r = await a.request(req("/api/stories", {}, { method: "POST", body: "{}" }));
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ code: "INPUT_INVALID" });
  });

  it("serves the reader without a token, with an SPA fallback and no traversal", async () => {
    const web = mkdtempSync(join(tmpdir(), "himyc-web-"));
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<!doctype html><title>reader</title>");
    writeFileSync(join(web, "assets", "app.js"), "console.log(1)");
    const w = app(web);
    const noToken = { authorization: "" };
    const index = await w.request(req("/s/0123456789abcdef", noToken));
    expect(index.status).toBe(200);
    expect(await index.text()).toContain("<title>reader</title>");
    const js = await w.request(req("/assets/app.js", noToken));
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(js.headers.get("cache-control")).toContain("immutable");
    expect((await w.request(req("/assets/missing.js", noToken))).status).toBe(404);
    const traversal = await w.request(req("/..%2F..%2F..%2Fetc%2Fpasswd", noToken));
    expect(await traversal.text()).not.toContain("root:");
  });

  it("explains when the reader isn't built", async () => {
    const r = await a.request(req("/", { authorization: "" }));
    expect(await r.text()).toContain("pnpm build:web");
  });
});

/** Reads an SSE stream; `onEvent` may act (e.g. give consent) as events arrive. */
async function follow(
  s: RunningServer,
  jobId: string,
  onEvent: (e: JobEvent) => Promise<void> | void = () => {},
): Promise<JobEvent[]> {
  const res = await fetch(`${s.origin}/api/jobs/${jobId}/events`, {
    headers: { authorization: `Bearer ${s.token}` },
  });
  expect(res.headers.get("content-type")).toContain("text/event-stream");
  const events: JobEvent[] = [];
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let i = buf.indexOf("\n\n");
    while (i !== -1) {
      const data = buf
        .slice(0, i)
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .join("\n");
      buf = buf.slice(i + 2);
      if (data) {
        const e = JSON.parse(data) as JobEvent;
        events.push(e);
        await onEvent(e);
      }
      i = buf.indexOf("\n\n");
    }
  }
  return events;
}

describe.skipIf(process.platform === "win32")("story jobs over HTTP (smart fake claude)", () => {
  let repo: FixtureRepo;
  let server: RunningServer;
  let log: string;
  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${server.origin}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${server.token}`, "content-type": "application/json" },
    });

  beforeAll(async () => {
    repo = new FixtureRepo();
    repo.commit("base", { "src/a.ts": "export const a = 1;\n", "yarn.lock": "x\n" });
    repo.commit("Make a configurable", {
      "src/a.ts":
        "export function readA(env = process.env) {\n  return Number(env.A ?? 1);\n}\n\nexport const a = readA();\n",
      "yarn.lock": "y\n",
    });
    const data = mkdtempSync(join(tmpdir(), "himyc-jobs-"));
    log = join(data, "calls.log");
    process.env.HIMYC_FAKE_LOG = log;
    const engine = new Engine({
      store: new Store(data),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    server = await startServer({ engine });
  });
  afterAll(async () => {
    delete process.env.HIMYC_FAKE_LOG;
    await server?.close();
    repo?.dispose();
  });

  it("asks for consent, generates, and serves the story", async () => {
    const created = await call("/api/stories", {
      method: "POST",
      body: JSON.stringify({ input: repo.dir }),
    });
    expect(created.status).toBe(202);
    const { jobId } = (await created.json()) as { jobId: string };

    let pendingWhileRunning: number | undefined;
    const events = await follow(server, jobId, async (e) => {
      if (e.type === "consent") {
        expect(e.preview.files).toBe(1);
        expect(e.preview.neverSent).toBe(1); // the lockfile never leaves the machine
        // the change, resolved, and the models that will read it, with their versions
        const head = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
          cwd: repo.dir,
          encoding: "utf8",
        }).trim();
        expect(e.preview.change).toEqual({
          label: `${basename(repo.dir)}@${head}`,
          subject: "Make a configurable",
        });
        expect(e.preview.models).toEqual([
          { label: "Opus 5.5", role: "analysis and writing" },
          { label: "Opus 5.5", role: "sorting" },
        ]);
        expect(e.preview.changedLines).toBeGreaterThan(0);
        // the size above which a run stops and asks, for the preview to warn before Send
        expect(e.preview.lineLimit).toBe(8000);
        const r = await call(`/api/jobs/${jobId}/consent`, {
          method: "POST",
          body: JSON.stringify({ accept: true }),
        });
        expect(r.status).toBe(204);
      }
      if (e.type === "stage" && e.stage === "triage" && e.status === "start") {
        const id = server.jobs.get(jobId)!.storyId!;
        pendingWhileRunning = (await call(`/api/stories/${id}`)).status;
      }
    });
    const types = events.map((e) => e.type);
    expect(types.slice(0, 1)).toEqual(["source"]);
    expect(types).toContain("consent");
    expect(types).toContain("stage");
    expect(types.at(-1)).toBe("done");
    expect(pendingWhileRunning).toBe(202);

    // live progress: triage is counted, and the summary names the file being sorted
    const progress = events.filter(
      (e): e is Extract<JobEvent, { type: "progress" }> => e.type === "progress",
    );
    const triage = progress.filter((e) => e.stage === "triage");
    expect(triage.some((e) => e.fraction === 1)).toBe(true);
    expect(progress.some((e) => e.activity === "thinking")).toBe(true);
    // …and says which model is answering, as Claude Code reports it
    // sorting follows the analysis model: no Haiku anywhere
    expect(triage.some((e) => e.model === "claude-opus-5-5")).toBe(true);
    expect(events.some((e) => JSON.stringify(e).includes("haiku"))).toBe(false);
    expect(progress.some((e) => e.stage === "present" && e.model === "claude-opus-5-5")).toBe(true);

    const done = events.at(-1) as Extract<JobEvent, { type: "done" }>;
    const got = await call(`/api/stories/${done.storyId}`);
    expect(got.status).toBe(200);
    const { story } = (await got.json()) as { story: unknown };
    const parsed = ChangeStory.parse(story);
    expect(parsed.status).toBe("complete");
    expect(parsed.warnings).toEqual([]);
    const present = parsed.provenance.stages.find((s) => s.name.startsWith("present"))!;
    expect(present).toMatchObject({ model: "opus", servedModel: "claude-opus-5-5" });
    // every diff block of a step has a walkthrough note
    for (const c of parsed.concepts) expect(c.presentation.annotations?.length).toBeGreaterThan(0);

    // the aliases are labelled with what they resolved to
    const models = (await (await call("/api/models")).json()) as {
      id: string;
      label: string;
      note?: string;
      resolvesTo?: string;
    }[];
    expect(models.find((m) => m.id === "opus")).toEqual({
      id: "opus",
      label: "Opus 5.5",
      note: "always the latest",
      resolvesTo: "claude-opus-5-5",
    });
    expect(models.some((m) => m.id.includes("haiku"))).toBe(false);

    const library = (await (await call("/api/stories")).json()) as { id: string }[];
    expect(library.map((s) => s.id)).toContain(done.storyId);
  });

  it("remembers consent for the repository, and replays events to late subscribers", async () => {
    const calls = readFileSync(log, "utf8").split("\n").length;
    const { jobId } = (await (
      await call("/api/stories", { method: "POST", body: JSON.stringify({ input: repo.dir }) })
    ).json()) as { jobId: string };
    await server.jobs.get(jobId)!.done;
    const events = await follow(server, jobId);
    expect(events.map((e) => e.type)).not.toContain("consent");
    expect(events.at(-1)?.type).toBe("done");
    expect(readFileSync(log, "utf8").split("\n").length).toBe(calls); // stage cache hit
  });

  it("sends nothing when consent is declined", async () => {
    const fresh = await startServer({
      engine: new Engine({
        store: new Store(mkdtempSync(join(tmpdir(), "himyc-decline-"))),
        runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
      }),
    });
    try {
      const before = readFileSync(log, "utf8");
      const post = await fetch(`${fresh.origin}/api/stories`, {
        method: "POST",
        headers: { authorization: `Bearer ${fresh.token}` },
        body: JSON.stringify({ input: repo.dir }),
      });
      const { jobId } = (await post.json()) as { jobId: string };
      const events = await follow(fresh, jobId, async (e) => {
        if (e.type === "consent")
          await fetch(`${fresh.origin}/api/jobs/${jobId}/consent`, {
            method: "POST",
            headers: { authorization: `Bearer ${fresh.token}` },
            body: JSON.stringify({ accept: false }),
          });
      });
      expect(events.at(-1)).toMatchObject({
        type: "error",
        error: {
          code: "CANCELLED",
          message: "Not sent — nothing left this computer.",
          details: { declined: true },
        },
      });
      expect(readFileSync(log, "utf8")).toBe(before);
    } finally {
      await fresh.close();
    }
  });

  it("answers a question about a step, streamed, and keeps it", async () => {
    const [story] = (await (await call("/api/stories")).json()) as { id: string }[];
    const asked = await call(`/api/stories/${story!.id}/questions`, {
      method: "POST",
      body: JSON.stringify({
        question: "Why read A from the environment?",
        stepId: "c-C1",
        note: { n: 1, text: "Reads A" },
        model: { model: "sonnet", effort: "low" },
      }),
    });
    expect(asked.status).toBe(202);
    const { answerId, threadId } = (await asked.json()) as { answerId: string; threadId: string };
    expect(threadId).toBe("step:c-C1");
    const res = await fetch(`${server.origin}/api/answers/${answerId}/events`, {
      headers: { authorization: `Bearer ${server.token}` },
    });
    const body = await res.text();
    const events = body
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5)) as { type: string; answer?: Record<string, unknown> });
    expect(events.some((e) => e.type === "delta")).toBe(true);
    const done = events.at(-1)!;
    expect(done.type).toBe("done");
    expect(done.answer).toMatchObject({
      question: "Why read A from the environment?",
      model: "sonnet",
      servedModel: "claude-sonnet-5-5",
      effort: "low",
      stepId: "c-C1",
    });
    expect(
      events.some(
        (e) =>
          e.type === "activity" && /Sonnet 5\.5/.test(String((e as { summary?: string }).summary)),
      ),
    ).toBe(true);
    expect(String(done.answer!.answer)).toContain("Fake answer");
    expect(done.answer!.filesRead).toEqual(["src/a.ts"]); // it could read the repository
    const saved = (await (await call(`/api/stories/${story!.id}/questions`)).json()) as unknown[];
    expect(saved).toHaveLength(1);
  });

  it("rejects malformed questions", async () => {
    const [story] = (await (await call("/api/stories")).json()) as { id: string }[];
    const r = await call(`/api/stories/${story!.id}/questions`, {
      method: "POST",
      body: JSON.stringify({ question: "" }),
    });
    expect(r.status).toBe(400);
    expect(
      (
        await call("/api/stories/0123456789abcdef/questions", {
          method: "POST",
          body: JSON.stringify({ question: "x" }),
        })
      ).status,
    ).toBe(404);
  });

  it("notices when Claude Code goes quiet", async () => {
    const runner = new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE], silenceMs: 300 });
    process.env.HIMYC_FAKE_DELAY_MS = "1600";
    const phases: string[] = [];
    try {
      await runner.generateText({
        model: "haiku",
        system: "x",
        messages: [{ role: "user", content: "hello" }],
        onEvent: (e) => {
          if (e.type === "activity") phases.push(e.phase);
        },
      });
    } finally {
      delete process.env.HIMYC_FAKE_DELAY_MS;
    }
    expect(phases[0]).toBe("launching");
    expect(phases).toContain("started");
    expect(phases).toContain("silent");
  });
});

/** `n` Kotlin services of `lines` lines each, indented 16 spaces deep like the owner's. */
function kotlinServices(n: number, lines: number): Record<string, string> {
  const files: Record<string, string> = {};
  for (let f = 0; f < n; f++) {
    const body = Array.from(
      { length: lines - 6 },
      (_, i) =>
        `                val value${i} = repository.findOrderLineByIdentifier(orderId = "o-${f}-${i}", tenant = tenantId).quantity * ${i + 1}`,
    );
    files[`services/src/main/kotlin/Service${f}.kt`] = [
      `package bovi.services.s${f}`,
      "",
      `class Service${f}(private val repository: OrderRepository) {`,
      "    fun total(orderId: String, tenantId: String): Int {",
      ...body,
      "    }",
      "}",
      "",
    ].join("\n");
  }
  return files;
}

describe.skipIf(process.platform === "win32")("telling a big change again (retry)", () => {
  let repo: FixtureRepo;
  let server: RunningServer;
  let engine: Engine;
  const call = (path: string, init: RequestInit = {}) =>
    fetch(`${server.origin}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${server.token}`, "content-type": "application/json" },
    });
  const lastEvent = async (jobId: string) => {
    await server.jobs.get(jobId)!.done;
    return server.jobs.get(jobId)!.events.at(-1)!;
  };

  beforeAll(async () => {
    repo = new FixtureRepo();
    repo.commit("base", { "README.md": "bovi\n" });
    repo.commit("Add the order services", kotlinServices(60, 140));
    engine = new Engine({
      store: new Store(mkdtempSync(join(tmpdir(), "himyc-big-"))),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    server = await startServer({ engine });
  });
  afterAll(async () => {
    await server?.close();
    repo?.dispose();
  });

  it("stops a change that is too big with its size in browser words, then tells it anyway", async () => {
    const created = await call("/api/stories", {
      method: "POST",
      body: JSON.stringify({ input: repo.dir, consent: true }),
    });
    const { jobId } = (await created.json()) as { jobId: string };
    const end = await lastEvent(jobId);
    expect(end).toEqual({
      type: "error",
      error: {
        code: "CHANGE_TOO_LARGE",
        message:
          "This change has 8,400 story-relevant lines in 60 changes — stories work best below 8,000.",
        hint: expect.stringContaining("takes longer and uses more of your plan"),
        details: { lines: 8400, units: 60, limit: 8000 },
      },
    });

    // unknown runs and runs still going can't be started again
    const unknown = await call("/api/jobs/00000000-0000-0000-0000-000000000000/retry", {
      method: "POST",
      body: "{}",
    });
    expect(unknown.status).toBe(404);

    const retried = await call(`/api/jobs/${jobId}/retry`, {
      method: "POST",
      body: JSON.stringify({ allowLarge: true }),
    });
    expect(retried.status).toBe(202);
    const { jobId: again } = (await retried.json()) as { jobId: string };
    expect(again).not.toBe(jobId);
    // the request is kept, with allowLarge passed through
    expect(server.jobs.get(again)!.request).toMatchObject({
      input: repo.dir,
      consent: true,
      allowLarge: true,
    });
    const busy = await call(`/api/jobs/${again}/retry`, { method: "POST", body: "{}" });
    expect(busy.status).toBe(409);
    const stillRunning = await call(`/api/jobs/${again}`, { method: "DELETE" });
    expect(stillRunning.status).toBe(409);

    // past the size check: it is told
    const told = await lastEvent(again);
    expect(told).toMatchObject({ type: "done" });
    const info = (await (await call(`/api/jobs/${again}`)).json()) as {
      retryable: boolean;
      change: { label: string };
      models: { label: string }[];
    };
    expect(info.retryable).toBe(true);
    expect(info.change.label).toMatch(new RegExp(`^${basename(repo.dir)}@[0-9a-f]{7}$`));
    expect(info.models.map((m) => m.label)).toEqual(["Opus 5.5", "Opus 5.5"]);

    // the failed run can be dismissed from the library
    expect((await call(`/api/jobs/${jobId}`, { method: "DELETE" })).status).toBe(204);
    expect((await call(`/api/jobs/${jobId}`)).status).toBe(404);
  }, 60_000);

  it("refuses to start a terminal's run again from the browser", async () => {
    const prepared = await engine.prepare(`${repo.dir}@HEAD~1`);
    engine.recordConsent(prepared);
    const job = server.jobs.startPrepared(prepared);
    await job.done;
    const r = await call(`/api/jobs/${job.id}/retry`, { method: "POST", body: "{}" });
    expect(r.status).toBe(409);
    expect(((await r.json()) as ApiError).hint).toContain("terminal");
  });
});

describe.skipIf(process.platform === "win32")("repository browser", () => {
  let repo: FixtureRepo;
  const a = app();
  beforeAll(() => {
    repo = new FixtureRepo();
    repo.commit("first", { "a.txt": "1\n" });
    repo.commit("second", { "a.txt": "2\n" });
  });
  afterAll(() => repo?.dispose());

  it("lists folders and marks repositories", async () => {
    const parent = join(repo.dir, "..");
    const r = await a.request(req(`/api/browse?path=${encodeURIComponent(parent)}`));
    const listing = (await r.json()) as { entries: { path: string; isRepo: boolean }[] };
    expect(listing.entries.find((e) => e.path === repo.dir)?.isRepo).toBe(true);
  });

  it("summarizes a repository and its history", async () => {
    const q = encodeURIComponent(repo.dir);
    const summary = (await (await a.request(req(`/api/repo?path=${q}`))).json()) as {
      branches: unknown[];
      headSha: string;
    };
    expect(summary.branches.length).toBe(1);
    const log = (await (await a.request(req(`/api/repo/log?path=${q}`))).json()) as {
      subject: string;
    }[];
    expect(log.map((c) => c.subject)).toEqual(["second", "first"]);
  });

  it("refuses revisions that look like git options", async () => {
    const q = encodeURIComponent(repo.dir);
    const r = await a.request(req(`/api/repo/log?path=${q}&ref=--output%3D%2Ftmp%2Fx`));
    expect(r.status).toBe(400);
    const post = await a.request(
      req(
        "/api/stories",
        {},
        {
          method: "POST",
          body: JSON.stringify({
            input: "x",
            source: { kind: "local-commit", repoPath: repo.dir, rev: "--output=/tmp/x" },
          }),
        },
      ),
    );
    expect(post.status).toBe(400); // refused before any job starts
    expect(await post.json()).toMatchObject({ code: "INPUT_INVALID" });
  });

  it("checks an input before starting a job, in the browser's words", async () => {
    const post = async (body: unknown) => {
      const r = await a.request(
        req("/api/stories", {}, { method: "POST", body: JSON.stringify(body) }),
      );
      return { status: r.status, body: (await r.json()) as ApiError & { jobId?: string } };
    };
    const missing = await post({ input: "/definitely/not/here" });
    expect(missing).toMatchObject({
      status: 400,
      body: { code: "SOURCE_NOT_FOUND", message: "No folder at /definitely/not/here" },
    });
    const plain = mkdtempSync(join(tmpdir(), "himyc-plain-"));
    const notRepo = await post({ input: plain });
    expect(notRepo).toMatchObject({
      status: 400,
      body: {
        message: "This folder isn't a git repository — browse to pick one",
        details: { path: plain },
      },
    });
    expect(await post({ input: "hello world" })).toMatchObject({
      status: 400,
      body: {
        code: "INPUT_INVALID",
        message: "“hello world” isn't a GitHub link, a folder or a revision",
      },
    });
    expect(await post({ input: `${repo.dir}@HEAD~99` })).toMatchObject({
      status: 400,
      body: { message: `“HEAD~99” is not a commit in ${basename(repo.dir)}` },
    });
    const range = await post({
      input: "x",
      source: {
        kind: "local-range",
        repoPath: repo.dir,
        base: "main",
        head: "nope",
        mergeBase: true,
      },
    });
    expect(range.body.message).toBe(`“nope” is not a commit in ${basename(repo.dir)}`);
    // a bare revision is read in the repository himyc started in
    await expect(checkRequest({ input: "HEAD~99" }, repo.dir)).rejects.toMatchObject({
      message: `“HEAD~99” is not a commit in ${basename(repo.dir)}`,
    });
    await expect(checkRequest({ input: "HEAD~1" }, plain)).rejects.toMatchObject({
      message: expect.stringContaining("which isn't a git repository — browse to pick one"),
      details: { path: plain },
    });
    expect(await checkRequest({ input: "HEAD~1" }, repo.dir)).toMatchObject({
      kind: "local-commit",
      repoPath: repo.dir,
      rev: "HEAD~1",
    });
    // GitHub inputs pass through to the job (no network here)
    expect(await checkRequest({ input: "acme/shop#482" }, plain)).toMatchObject({
      kind: "github-pr",
    });
    // …and a good one starts a job
    expect(await post({ input: repo.dir })).toMatchObject({ status: 202 });
  });

  it("names the repository bare revisions are read in", async () => {
    const r = await a.request(req(`/api/browse?path=${encodeURIComponent(repo.dir)}`));
    const listing = (await r.json()) as DirListing;
    const top = execFileSync("git", ["rev-parse", "--show-toplevel"], { encoding: "utf8" }).trim();
    expect(listing.cwdRepo).toEqual({ name: basename(top), root: top });
    expect(await cwdRepo(mkdtempSync(join(tmpdir(), "himyc-nogit-")))).toBeNull();
  });

  it("maps model and effort choices onto roles", () => {
    const engine = new Engine({
      store: new Store(mkdtempSync(join(tmpdir(), "himyc-prof-"))),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    // with nothing saved, one model everywhere, never Haiku
    expect(engine.profile().roles).toEqual({
      analysis: "opus",
      writing: "opus",
      light: "opus",
      questions: "opus",
    });
    expect(engine.profile().effort).toBeUndefined();
    // a run's choice: sorting and questions follow it, model and effort
    const p = engine.profile({ main: { model: "claude-opus-5-5", effort: "xhigh" } });
    expect(p.roles).toEqual({
      analysis: "claude-opus-5-5",
      writing: "claude-opus-5-5",
      light: "claude-opus-5-5",
      questions: "claude-opus-5-5",
    });
    expect(p.effort).toEqual({
      analysis: "xhigh",
      writing: "xhigh",
      light: "xhigh",
      questions: "xhigh",
    });
    // saved settings apply to every story; a group with its own model keeps its own effort
    engine.saveModelSettings({
      main: { model: "opus", effort: "max" },
      light: { model: "sonnet" },
      questions: { effort: "low" },
    });
    expect(engine.profile()).toMatchObject({
      roles: { analysis: "opus", writing: "opus", light: "sonnet", questions: "opus" },
      effort: { analysis: "max", writing: "max", questions: "low" },
    });
    expect(engine.profile().effort?.light).toBeUndefined();
    expect(engine.settings().effective).toEqual({
      main: { model: "opus", label: "Opus 5.5", effort: "max" },
      light: { model: "sonnet", label: "Sonnet 5.5" },
      questions: { model: "opus", label: "Opus 5.5", effort: "low" },
    });
    expect(() => engine.saveModelSettings({ light: { model: "haiku" } })).toThrow(
      /Haiku is not used/,
    );
  });

  it("labels aliases with the version they last resolved to", async () => {
    const data = mkdtempSync(join(tmpdir(), "himyc-models-"));
    const engine = new Engine({
      store: new Store(data),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    const before = await engine.models();
    expect(before.map((m) => m.label)).toEqual([
      "Opus 5.5",
      "Sonnet 5.5",
      "Fable 5.1",
      "Fable 5.1",
      "Opus 5.5",
      "Sonnet 5.5",
    ]);
    expect(before.filter((m) => m.note === "always the latest").map((m) => m.id)).toEqual([
      "opus",
      "sonnet",
      "fable",
    ]);

    // a call through the engine's router reports the model that answered
    const fake = new Engine({
      store: new Store(data),
      runner: new FakeRunner(() => ({ text: "ok", servedModel: "claude-opus-6-0" })),
    });
    await fake
      .router({ runner: "fake", default: "opus", roles: {} })
      .for("writing")
      .generateText({ system: "", messages: [] });
    engine.rememberServed("claude-sonnet-5-5", "claude-sonnet-6-0"); // pinned: not an alias
    engine.rememberServed("haiku", "not a model; rm -rf /"); // not a model name
    const after = await engine.models();
    expect(after.find((m) => m.id === "opus")).toMatchObject({
      label: "Opus 6.0",
      resolvesTo: "claude-opus-6-0",
    });
    expect(after.find((m) => m.id === "haiku")).toBeUndefined();
    expect(after.find((m) => m.id === "sonnet")?.label).toBe("Sonnet 5.5");
    expect(JSON.parse(readFileSync(join(data, "models.json"), "utf8"))).toMatchObject({
      opus: { model: "claude-opus-6-0" },
    });
  });
});

describe("where stories are saved, and what exports are called (Settings)", () => {
  const ID = "0123456789abcdef";
  const raw = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
  );

  function setup() {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-set-")));
    store.saveStory(ChangeStory.parse({ ...raw.story, id: ID }), DiffBundle.parse(raw.bundle));
    const engine = new Engine({ store, runner: new FakeRunner(() => ({ value: {} })) });
    const a = createApp({ engine, jobs: new JobRunner(engine), token: TOKEN, port: () => PORT });
    const call = (path: string, method = "GET", body?: unknown) =>
      a.request(
        req(
          path,
          { "content-type": "application/json" },
          { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) },
        ),
      );
    const put = (body: unknown) => call("/api/settings", "PUT", body);
    return { store, call, put };
  }

  it("shows the folder in use, and the pattern exports are named by", async () => {
    const { store, call } = setup();
    const settings = (await (await call("/api/settings")).json()) as SettingsResponse;
    expect(settings.storiesFolder).toEqual({
      path: join(store.root, "stories"),
      defaultPath: join(store.root, "stories"),
      chosen: false,
      usable: true,
      stories: 1,
    });
    expect(settings.exportName).toBe("{repo}-{change}-story");
    expect(settings.moved).toBeUndefined();
  });

  it("moves the stories to the folder that was chosen, and the library follows", async () => {
    const { store, call, put } = setup();
    const folder = join(mkdtempSync(join(tmpdir(), "himyc-library-")), "my stories");
    const res = await put({ storiesDir: folder });
    expect(res.status).toBe(200);
    const next = (await res.json()) as SettingsResponse;
    expect(next.storiesFolder).toMatchObject({
      path: folder,
      chosen: true,
      usable: true,
      stories: 1,
    });
    expect(next.moved).toEqual({ moved: 1, left: 0 });
    expect(existsSync(join(folder, ID, "story.json"))).toBe(true);
    expect(existsSync(join(store.defaultStoriesDir, ID))).toBe(false);

    const list = (await (await call("/api/stories")).json()) as LibraryItem[];
    expect(list.map((s) => s.id)).toEqual([ID]);
    expect((await call(`/api/stories/${ID}`)).status).toBe(200);
    expect((await call(`/api/stories/${ID}/export?format=json`)).status).toBe(200);

    // other changes leave the folder alone, and a plain read doesn't claim a move
    const same = (await (await put({ explainTests: true })).json()) as SettingsResponse;
    expect(same.storiesFolder.path).toBe(folder);
    expect(same.moved).toBeUndefined();

    // back to the default, leaving the stories where they are: the library is empty again
    const back = (await (
      await put({ storiesDir: null, moveStories: false })
    ).json()) as SettingsResponse;
    expect(back.storiesFolder).toMatchObject({ chosen: false, stories: 0 });
    expect(back.moved).toEqual({ moved: 0, left: 0 });
    expect(await (await call("/api/stories")).json()).toEqual([]);
    expect(existsSync(join(folder, ID, "story.json"))).toBe(true);
  });

  it("names an export as chosen, in the download's file name", async () => {
    const { call, put } = setup();
    const file = async (format: string) =>
      (await call(`/api/stories/${ID}/export?format=${format}`)).headers.get("content-disposition");
    expect(await file("json")).toBe('attachment; filename="shop-pr482-story.json"');

    const res = await put({ exportName: "{repo}-{title}" });
    expect(((await res.json()) as SettingsResponse).exportName).toBe("{repo}-{title}");
    expect(await file("json")).toBe(
      'attachment; filename="shop-make-payment-retries-idempotent.json"',
    );
    expect(await file("md")).toBe('attachment; filename="shop-make-payment-retries-idempotent.md"');

    await put({ exportName: "{date}_{repo}-{change}" });
    expect(await file("json")).toBe('attachment; filename="2026-09-23_shop-pr482.json"');

    // null: the default again
    const reset = (await (await put({ exportName: null })).json()) as SettingsResponse;
    expect(reset.exportName).toBe("{repo}-{change}-story");
    expect(await file("json")).toBe('attachment; filename="shop-pr482-story.json"');
  });

  it("refuses what it can't use, in words, and changes nothing", async () => {
    const { store, call, put } = setup();
    const refused = async (body: unknown) => {
      const res = await put(body);
      expect(res.status).toBe(400);
      return (await res.json()) as ApiError;
    };
    expect(await refused({ storiesDir: "relative/folder" })).toMatchObject({
      code: "INPUT_INVALID",
      message: expect.stringContaining("not a full path"),
    });
    expect(await refused({ storiesDir: "" })).toMatchObject({ code: "INPUT_INVALID" });
    expect(await refused({ storiesDir: join(store.storiesDir, "inside") })).toMatchObject({
      code: "INPUT_INVALID",
    });
    expect(await refused({ exportName: "{owner}" })).toMatchObject({
      code: "INPUT_INVALID",
      message: expect.stringContaining("“{owner}” is not a part"),
    });
    expect(await refused({ exportName: "" })).toMatchObject({
      message: expect.stringContaining("Write a name"),
    });
    expect(await refused({ exportName: "{repo}/{title}" })).toMatchObject({
      code: "INPUT_INVALID",
    });
    expect(await refused({ storiesDir: 5 })).toMatchObject({ code: "INPUT_INVALID" });
    // a name that can't be used stops the change before the stories move
    const folder = join(mkdtempSync(join(tmpdir(), "himyc-library-")), "library");
    await refused({ storiesDir: folder, exportName: "{nope}" });
    expect(existsSync(folder)).toBe(false);
    const settings = (await (await call("/api/settings")).json()) as SettingsResponse;
    expect(settings.storiesFolder).toMatchObject({ chosen: false, stories: 1 });
    expect(settings.exportName).toBe("{repo}-{change}-story");
  });

  it("says the folder can't be used when it has gone, in the doctor too", async () => {
    const { call, put } = setup();
    const base = mkdtempSync(join(tmpdir(), "himyc-disk-"));
    await put({ storiesDir: join(base, "library") });
    rmSync(base, { recursive: true, force: true });
    const settings = (await (await call("/api/settings")).json()) as SettingsResponse;
    expect(settings.storiesFolder).toMatchObject({ chosen: true, usable: false, stories: 0 });
    const report = (await (await call("/api/doctor")).json()) as {
      checks: { id: string; ok: boolean; detail: string; fix?: string }[];
      storiesDir: string;
    };
    expect(report.storiesDir).toBe(join(base, "library"));
    expect(report.checks.find((c) => c.id === "stories")).toMatchObject({
      ok: false,
      detail: expect.stringContaining("missing or can't be written to"),
      fix: expect.stringContaining("choose another folder in Settings"),
    });
  });
});

describe.skipIf(process.platform === "win32")("a stories folder that has gone", () => {
  it("stops a run before any model is called", async () => {
    const repo = new FixtureRepo();
    repo.commit("base", { "src/a.ts": "export const a = 1;\n" });
    repo.commit("Make a configurable", { "src/a.ts": "export const a = Number(process.env.A);\n" });
    const data = mkdtempSync(join(tmpdir(), "himyc-gone-"));
    const log = join(data, "calls.log");
    process.env.HIMYC_FAKE_LOG = log;
    const engine = new Engine({
      store: new Store(data),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    const server = await startServer({ engine });
    try {
      // the folder was on a disk that is gone: a file stands where it was
      const base = mkdtempSync(join(tmpdir(), "himyc-disk-"));
      engine.store.useStoriesDir(join(base, "library"));
      rmSync(base, { recursive: true, force: true });
      writeFileSync(base, "x");

      const created = await fetch(`${server.origin}/api/stories`, {
        method: "POST",
        headers: { authorization: `Bearer ${server.token}`, "content-type": "application/json" },
        body: JSON.stringify({ input: repo.dir }),
      });
      const { jobId } = (await created.json()) as { jobId: string };
      const events = await follow(server, jobId, async (e) => {
        if (e.type === "consent")
          await fetch(`${server.origin}/api/jobs/${jobId}/consent`, {
            method: "POST",
            headers: {
              authorization: `Bearer ${server.token}`,
              "content-type": "application/json",
            },
            body: JSON.stringify({ accept: true }),
          });
      });
      const end = events.at(-1);
      expect(end).toMatchObject({ type: "error", error: { code: "STORE_UNAVAILABLE" } });
      expect(end?.type === "error" && end.error.message).toContain("can't save stories");
      // nothing was sent to a model: a story that can't be saved would cost the whole run
      expect(existsSync(log)).toBe(false);
    } finally {
      delete process.env.HIMYC_FAKE_LOG;
      await server.close();
      repo.dispose();
    }
  });
});
