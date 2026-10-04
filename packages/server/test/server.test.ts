import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FixtureRepo, SMART_FAKE_CLAUDE } from "@himyc/fixtures";
import { ClaudeCodeRunner, FakeRunner } from "@himyc/models";
import { ChangeStory, type JobEvent } from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp, Engine, JobRunner, type RunningServer, startServer } from "../src";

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
    expect(triage.some((e) => e.model === "claude-haiku-4-5-20251001")).toBe(true);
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
    expect(models.find((m) => m.id === "claude-haiku-4-5-20251001")?.label).toBe("Haiku 4.5");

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
      expect(events.at(-1)).toMatchObject({ type: "error", error: { code: "CANCELLED" } });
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
    expect(post.status).toBe(202); // accepted, then refused inside the job
  });

  it("maps model and effort choices onto roles", () => {
    const engine = new Engine({
      store: new Store(mkdtempSync(join(tmpdir(), "himyc-prof-"))),
      runner: new ClaudeCodeRunner({ command: [SMART_FAKE_CLAUDE] }),
    });
    const p = engine.profile({ main: { model: "claude-opus-5-5", effort: "xhigh" } });
    expect(p.roles).toMatchObject({
      analysis: "claude-opus-5-5",
      writing: "claude-opus-5-5",
      light: "haiku",
    });
    expect(p.effort).toEqual({ analysis: "xhigh", writing: "xhigh", questions: "xhigh" });
    expect(engine.profile().effort).toBeUndefined();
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
      "Haiku 4.5",
      "Fable 5.1",
      "Fable 5.1",
      "Opus 5.5",
      "Sonnet 5.5",
      "Haiku 4.5",
    ]);
    expect(before.filter((m) => m.note === "always the latest").map((m) => m.id)).toEqual([
      "opus",
      "sonnet",
      "haiku",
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
    expect(after.find((m) => m.id === "haiku")?.label).toBe("Haiku 4.5");
    expect(after.find((m) => m.id === "sonnet")?.label).toBe("Sonnet 5.5");
    expect(JSON.parse(readFileSync(join(data, "models.json"), "utf8"))).toMatchObject({
      opus: { model: "claude-opus-6-0" },
    });
  });
});
