import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Answer,
  EXPORT_DATA_ID,
  EXPORT_FORMAT_VERSION,
  EXPORT_GZIP_TYPE,
  type JobEvent,
} from "@himyc/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiDataSource,
  ApiRequestError,
  errorText,
  FixtureDataSource,
  isOfflinePage,
  offlineExportedAt,
  STALE_LINK,
  StaticDataSource,
  savedAnswers,
} from "../src/data/source";

const raw = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../packages/fixtures/data/retry-idempotency.json"),
    "utf8",
  ),
) as { story: { id: string }; bundle: unknown };

interface Call {
  url: string;
  init: RequestInit;
}

/** fetch answering from a list of responses, recording each request. */
function serve(...responses: (Response | (() => Response) | Error)[]) {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = responses.shift();
    if (!r) throw new Error(`unexpected request ${url}`);
    if (r instanceof Error) throw r;
    return typeof r === "function" ? r() : r;
  });
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const headers = (c: Call) => (c.init.headers ?? {}) as Record<string, string>;

afterEach(() => vi.unstubAllGlobals());

describe("errors in the reader's words", () => {
  it("tells a stale link how to get a fresh one", () => {
    expect(errorText(new ApiRequestError(401, { code: "UNAUTHORIZED", message: "Wrong" }))).toBe(
      STALE_LINK,
    );
  });

  it("keeps every other message as it is", () => {
    const noToken = new ApiRequestError(401, { code: "NO_TOKEN", message: "Open it via himyc" });
    expect(errorText(noToken)).toBe("Open it via himyc");
    expect(errorText(new ApiRequestError(404, { code: "NOT_FOUND", message: "No story" }))).toBe(
      "No story",
    );
    expect(errorText(new Error("boom"))).toBe("boom");
    expect(errorText("plain")).toBe("plain");
  });
});

describe("the launch token", () => {
  function browser(hash: string, stored: Record<string, string> = {}, blocked = false) {
    const m = new Map(Object.entries(stored));
    const replace = vi.fn();
    vi.stubGlobal("location", { hash, pathname: "/s/x", search: "?a=1" });
    vi.stubGlobal("history", { replaceState: replace });
    vi.stubGlobal("sessionStorage", {
      getItem: (k: string) => {
        if (blocked) throw new Error("blocked");
        return m.get(k) ?? null;
      },
      setItem: (k: string, v: string) => {
        if (blocked) throw new Error("blocked");
        m.set(k, v);
      },
    });
    return { m, replace };
  }

  it("is taken from the address, kept for this tab and dropped from the address bar", () => {
    const { m, replace } = browser("#token=Ab3_x-9");
    const api = new ApiDataSource();
    expect(api.connected).toBe(true);
    expect(m.get("himyc-token")).toBe("Ab3_x-9");
    expect(replace).toHaveBeenCalledWith(null, "", "/s/x?a=1");
  });

  it("comes back from this tab's storage after a reload", () => {
    browser("", { "himyc-token": "kept" });
    expect(new ApiDataSource().connected).toBe(true);
    browser("#c-C1/2");
    expect(new ApiDataSource().connected).toBe(false);
  });

  it("still works from the address when storage is blocked", async () => {
    browser("#token=only-here", {}, true);
    const api = new ApiDataSource();
    expect(api.connected).toBe(true);
    const calls = serve(json([]));
    await api.list();
    expect(headers(calls[0]!).Authorization).toBe("Bearer only-here");
    browser("", {}, true);
    expect(new ApiDataSource().connected).toBe(false);
  });
});

describe("the local engine API", () => {
  const api = new ApiDataSource("http://127.0.0.1:4777", "tok");

  it("sends the token as a header, and JSON only with a body", async () => {
    const calls = serve(json([]), json({ jobId: "j1" }));
    await api.list();
    expect(calls[0]!.url).toBe("http://127.0.0.1:4777/api/stories");
    expect(headers(calls[0]!)).toEqual({ Authorization: "Bearer tok" });
    await api.create({ input: "HEAD" } as never);
    expect(calls[1]!.init.method).toBe("POST");
    expect(headers(calls[1]!)).toEqual({
      Authorization: "Bearer tok",
      "Content-Type": "application/json",
    });
    expect(JSON.parse(String(calls[1]!.init.body))).toEqual({ input: "HEAD" });
  });

  it("marks library cards as engine stories", async () => {
    serve(json([{ id: "s1", title: "T" }]));
    expect(await api.list()).toEqual([{ id: "s1", title: "T", kind: "story" }]);
  });

  it("turns an error response into an ApiRequestError with the engine's error", async () => {
    serve(json({ code: "NOT_FOUND", message: "No story s9" }, 404));
    const e = await api.get("s9").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiRequestError);
    expect((e as ApiRequestError).status).toBe(404);
    expect((e as ApiRequestError).error.code).toBe("NOT_FOUND");
    expect((e as Error).message).toBe("No story s9");
  });

  it("names the status when the error has no JSON body", async () => {
    serve(new Response("<html>Bad gateway</html>", { status: 502 }));
    const e = (await api.doctor().catch((x: unknown) => x)) as ApiRequestError;
    expect(e.error).toEqual({ code: "HTTP", message: "502" });
  });

  it("escapes ids and queries in the path", async () => {
    const calls = serve(
      json({ jobId: "j" }, 202),
      new Response(null, { status: 204 }),
      json({ entries: [] }),
      json({}),
      json({ sha: "a", short: "a" }),
      json([]),
    );
    await api.get("a/b c?");
    await api.deleteStory("../x");
    await api.browse("/home/me/my code");
    await api.repo("C:\\work & play");
    await api.rev("/r", "main~1");
    await api.log("/r", "feat/x", 40);
    expect(calls.map((c) => c.url.replace("http://127.0.0.1:4777", ""))).toEqual([
      "/api/stories/a%2Fb%20c%3F",
      "/api/stories/..%2Fx",
      "/api/browse?path=%2Fhome%2Fme%2Fmy%20code",
      "/api/repo?path=C%3A%5Cwork%20%26%20play",
      "/api/repo/rev?path=%2Fr&ref=main%7E1",
      "/api/repo/log?path=%2Fr&ref=feat%2Fx&skip=40&limit=40",
    ]);
    expect(calls[1]!.init.method).toBe("DELETE");
  });

  it("reports a story still being written as its job", async () => {
    serve(json({ jobId: "job-7" }, 202));
    expect(await api.get("s1")).toEqual({ pendingJob: "job-7" });
  });

  it("checks a finished story against the schema", async () => {
    serve(json({ story: raw.story, bundle: raw.bundle }));
    const got = await api.get("s1");
    expect("story" in got && got.story.id).toBe(raw.story.id);
    serve(json({ story: { id: "broken" }, bundle: raw.bundle }));
    await expect(api.get("s1")).rejects.toThrow();
  });

  it("without a token: an empty library, no pages, and a story says how to open it", async () => {
    const offline = new ApiDataSource("", "");
    const calls = serve();
    expect(offline.connected).toBe(false);
    expect(await offline.list()).toEqual([]);
    expect(await offline.pages()).toEqual({ folders: [], pages: [] });
    const e = (await offline.get("s1").catch((x: unknown) => x)) as ApiRequestError;
    expect(e.status).toBe(401);
    expect(e.error.code).toBe("NO_TOKEN");
    // not "this link is stale": there never was a link
    expect(errorText(e)).toBe("Open stories through the link himyc prints.");
    expect(calls).toHaveLength(0);
  });

  it("saves a bare model choice as the models, and a partial change as it is", async () => {
    const calls = serve(json({}), json({}), json({}));
    await api.saveSettings({ main: { model: "sonnet" } } as never);
    await api.saveSettings({ explainTests: true });
    await api.saveSettings({});
    expect(calls.map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { models: { main: { model: "sonnet" } } },
      { explainTests: true },
      { models: {} },
    ]);
    expect(calls.every((c) => c.init.method === "PUT")).toBe(true);
  });

  it("sends a retry's options and reads back the new job", async () => {
    const calls = serve(json({ jobId: "j2" }));
    expect(await api.retry("j1", { allowLarge: true })).toBe("j2");
    expect(calls[0]!.url).toMatch(/\/api\/jobs\/j1\/retry$/);
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ allowLarge: true });
  });

  it("asks for an export in the format, with or without the questions", async () => {
    const calls = serve(new Response("# md"), new Response("{}"));
    expect(await (await api.exportFile("s 1", "md", { qa: true })).text()).toBe("# md");
    await api.exportFile("s1", "json", { qa: false });
    expect(calls.map((c) => c.url.replace("http://127.0.0.1:4777", ""))).toEqual([
      "/api/stories/s%201/export?format=md&qa=1",
      "/api/stories/s1/export?format=json&qa=0",
    ]);
  });
});

describe("Claude Code's status", () => {
  const api = new ApiDataSource("", "tok");
  const provider = (available: boolean, authenticated: boolean | "unknown") =>
    json([{ label: "Claude Code", status: { available, authenticated, detail: "v2" } }]);

  it("for the top bar: ready, not confirmed, or failing", async () => {
    serve(provider(true, true), provider(true, "unknown"), provider(true, false));
    expect(await api.claudeStatus()).toEqual({ state: "ok", detail: "v2" });
    expect(await api.claudeStatus()).toEqual({ state: "unknown", detail: "v2" });
    expect(await api.claudeStatus()).toEqual({ state: "failed", detail: "v2" });
    serve(provider(false, true), json([]));
    expect((await api.claudeStatus()).state).toBe("failed");
    expect(await api.claudeStatus()).toEqual({
      state: "failed",
      detail: "No model runner configured",
    });
  });

  it("is a stale link when the engine refuses the token or no longer answers", async () => {
    serve(json({ code: "UNAUTHORIZED", message: "x" }, 401), new TypeError("fetch failed"));
    expect((await api.claudeStatus()).state).toBe("expired");
    expect((await api.claudeStatus()).state).toBe("expired");
  });

  it("lets other engine errors through", async () => {
    serve(json({ code: "INTERNAL", message: "boom" }, 500));
    await expect(api.claudeStatus()).rejects.toBeInstanceOf(ApiRequestError);
  });

  it("for the new-story page: usable unless unavailable or signed out", async () => {
    serve(provider(true, "unknown"), provider(true, false), provider(false, true), json([]));
    expect(await api.providerStatus()).toEqual({ ok: true, detail: "v2" });
    expect((await api.providerStatus()).ok).toBe(false);
    expect((await api.providerStatus()).ok).toBe(false);
    expect(await api.providerStatus()).toEqual({
      ok: false,
      detail: "No model runner configured",
    });
  });
});

describe("following a job's events", () => {
  const api = new ApiDataSource("", "tok");

  function stream(chunks: string[]) {
    const enc = new TextEncoder();
    return new Response(
      new ReadableStream({
        start(c) {
          for (const ch of chunks) c.enqueue(enc.encode(ch));
          c.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  }

  it("reads events split across chunks, joins multi-line data and skips the rest", async () => {
    const calls = serve(
      stream([
        ': keep-alive\n\ndata: {"type":"story-id",',
        '"storyId":"s1"}\n\nevent: stage\ndata: {"type":"stage","stage":"triage","status":"start"}\n',
        '\ndata: {"type":"no-such-event"}\n\n',
        'data: {"type":"source",\ndata: "phase":"cloning"}\n\n',
        'data: {"type":"story-id","storyId":"unfinished"}',
      ]),
    );
    const got: JobEvent[] = [];
    const ctrl = new AbortController();
    await api.follow("j1", (e) => got.push(e), ctrl.signal);
    expect(got).toEqual([
      { type: "story-id", storyId: "s1" },
      { type: "stage", stage: "triage", status: "start" },
      { type: "source", phase: "cloning" },
    ]);
    expect(calls[0]!.url).toBe("/api/jobs/j1/events");
    expect(headers(calls[0]!)).toEqual({ Authorization: "Bearer tok" });
    expect(calls[0]!.init.signal).toBe(ctrl.signal);
  });

  it("follows an answer the same way", async () => {
    const calls = serve(
      stream([
        'data: {"type":"delta","text":"Because"}\n\n',
        'data: {"type":"delta","text":" x"}\n\n',
      ]),
    );
    const got: unknown[] = [];
    await api.followAnswer("a1", (e) => got.push(e), new AbortController().signal);
    expect(got).toEqual([
      { type: "delta", text: "Because" },
      { type: "delta", text: " x" },
    ]);
    expect(calls[0]!.url).toBe("/api/answers/a1/events");
  });

  it("fails in plain words when the stream cannot be followed", async () => {
    serve(json({ code: "NOT_FOUND", message: "x" }, 404));
    const e = (await api
      .follow("j9", () => {}, new AbortController().signal)
      .catch((x: unknown) => x)) as ApiRequestError;
    expect(e).toBeInstanceOf(ApiRequestError);
    expect(e.status).toBe(404);
    expect(e.message).toBe("The stream could not be followed.");
  });
});

describe("the story embedded in an offline page", () => {
  const answer = (id: string, stepId: string, storyId = raw.story.id): Answer => ({
    id,
    storyId,
    threadId: id,
    stepId,
    question: "Why?",
    answer: "Because.",
    model: "sonnet",
    createdAt: "2026-10-01T00:00:00Z",
    filesRead: [],
    status: "done",
  });
  const envelope = {
    kind: "himyc-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: "2026-10-30T12:00:00.000Z",
    exportedBy: "reader",
    story: raw.story,
    bundle: raw.bundle,
    answers: [answer("a1", "c-C1"), answer("a2", "problem"), answer("a3", "c-C1")],
  };

  const doc = (el: { type?: string; text: string | null } | null) =>
    ({
      getElementById: (id: string) =>
        el && id === EXPORT_DATA_ID
          ? { textContent: el.text, getAttribute: (k: string) => (k === "type" ? el.type : null) }
          : null,
    }) as unknown as Document;

  async function gzip(text: string) {
    const bytes = new Uint8Array(
      await new Response(
        new Blob([text]).stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer(),
    );
    return Buffer.from(bytes).toString("base64");
  }

  it("refuses a page without a story, or with one it cannot read", async () => {
    expect(isOfflinePage()).toBe(false);
    expect(offlineExportedAt()).toBeNull();
    expect(savedAnswers("c-C1")).toBeNull();
    await expect(StaticDataSource.fromDocument(doc(null))).rejects.toThrow(
      "This page has no story in it.",
    );
    // the template's empty slot
    await expect(
      StaticDataSource.fromDocument(doc({ type: "application/json", text: " null " })),
    ).rejects.toThrow("no story");
    await expect(
      StaticDataSource.fromDocument(doc({ type: "application/json", text: "{not json" })),
    ).rejects.toThrow("could not be read");
    await expect(
      StaticDataSource.fromDocument(doc({ type: EXPORT_GZIP_TYPE, text: "bm90IGd6aXA=" })),
    ).rejects.toThrow("could not be read");
    await expect(
      StaticDataSource.fromDocument(
        doc({ type: "application/json", text: JSON.stringify({ ...envelope, formatVersion: 99 }) }),
      ),
    ).rejects.toThrow("incompatible version");
    // a page that failed to load is still not an offline page
    expect(isOfflinePage()).toBe(false);
  });

  it("reads a gzipped story, then serves only it, with its saved answers per step", async () => {
    const source = await StaticDataSource.fromDocument(
      doc({ type: EXPORT_GZIP_TYPE, text: await gzip(JSON.stringify(envelope)) }),
    );
    expect(isOfflinePage()).toBe(true);
    expect(offlineExportedAt()).toBe("2026-10-30T12:00:00.000Z");
    expect(savedAnswers("c-C1")?.map((a) => a.id)).toEqual(["a1", "a3"]);
    expect(savedAnswers("c-C9")).toEqual([]);

    expect(source.storyId).toBe(raw.story.id);
    const list = await source.list();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: raw.story.id, kind: "story" });
    expect((await source.get(raw.story.id)).story.id).toBe(raw.story.id);
    await expect(source.get("another")).rejects.toThrow("different story");
  });
});

describe("the reference stories (development)", () => {
  const fixtures = new FixtureDataSource();

  it("lists every fixture in the index's order, with what it is there to show", async () => {
    const index = JSON.parse(
      readFileSync(join(import.meta.dirname, "../../../packages/fixtures/data/index.json"), "utf8"),
    ) as { name: string; description: string }[];
    const list = await fixtures.list();
    expect(list.map((i) => [i.id, i.kind, i.note])).toEqual(
      index.map((i) => [i.name, "fixture", i.description]),
    );
  });

  it("names a fixture that does not exist", async () => {
    await expect(fixtures.get("nope")).rejects.toThrow("No fixture named “nope”");
  });
});
