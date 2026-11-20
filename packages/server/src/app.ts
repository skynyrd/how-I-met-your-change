// The HTTP API. Bound to 127.0.0.1; every /api call needs the launch token.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  buildEnvelope,
  houseFontCss,
  renderExportHtml,
  storyJson,
  storyToMarkdown,
} from "@himyc/export";
import {
  type Answer,
  type AnswerEvent,
  CreateStoryRequest,
  checkExportName,
  type DirListing,
  EngineError,
  type ExportPageList,
  exportFileName,
  isEngineError,
  type JobEvent,
  type LibraryItem,
  type LocatedChange,
  LocateRequest,
  QuestionRequest,
  SettingsChange,
  type SourceRef,
  type StoryPending,
} from "@himyc/schema";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { listDir, repoLog, repoRev, repoSummary } from "./browse";
import { checkRequest, cwdRepo } from "./check";
import { doctor } from "./doctor";
import type { Engine } from "./engine";
import { type JobRunner, toApiError } from "./jobs";
import { library } from "./library";
import { ExportPages } from "./pages";
import { QuestionRunner } from "./questions";
import { guard, securityHeaders } from "./security";
import { serveWeb } from "./static";

export interface AppOptions {
  engine: Engine;
  jobs: JobRunner;
  token: string;
  port: () => number;
  webRoot?: string;
  allowedOrigins?: string[];
  /** Opens an exported page in the default browser (tests replace it). */
  openFile?: (path: string) => Promise<void>;
}

/** Story ids are 16 hex characters; anything else never reaches the file system. */
const STORY_ID = /^[0-9a-f]{16}$/;
const JOB_ID = /^[0-9a-f-]{36}$/;
const PAGE_ID = /^[0-9a-f]{16}$/;

const error = (code: string, message: string, hint?: string) => ({
  code,
  message,
  ...(hint ? { hint } : {}),
});

export function createApp(opts: AppOptions) {
  const { engine, jobs } = opts;
  const questions = new QuestionRunner(engine);
  const pages = new ExportPages(engine.store.root, opts.openFile);
  const app = new Hono();
  app.use("*", securityHeaders);
  app.use(
    "*",
    guard({
      token: opts.token,
      port: opts.port,
      ...(opts.allowedOrigins ? { allowedOrigins: opts.allowedOrigins } : {}),
    }),
  );

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/doctor", async (c) => c.json(await doctor(engine)));

  app.get("/api/models", async (c) => c.json(await engine.models()));

  // the models, the stories folder and the export names: set once, for every story
  app.get("/api/settings", (c) => c.json(engine.settings()));
  app.put("/api/settings", async (c) => {
    const body = SettingsChange.safeParse(await c.req.json().catch(() => null));
    if (!body.success)
      return c.json(
        error(
          "INPUT_INVALID",
          "Expected {models?, explainTests?, exportFolders?, storiesDir?, moveStories?, exportName?}",
        ),
        400,
      );
    const change = body.data;
    try {
      // what can be checked without touching anything comes first, so a bad
      // name never follows a stories move
      if (typeof change.exportName === "string") {
        const problem = checkExportName(change.exportName);
        if (problem) throw new EngineError("INPUT_INVALID", problem);
      }
      if (change.models) engine.saveModelSettings(change.models);
      if (change.explainTests !== undefined) engine.store.saveExplainTests(change.explainTests);
      if (change.exportFolders) engine.saveExportFolders(change.exportFolders);
      if (change.exportName !== undefined) engine.store.saveExportName(change.exportName);
      const moved =
        change.storiesDir !== undefined
          ? engine.store.useStoriesDir(change.storiesDir, {
              ...(change.moveStories !== undefined ? { move: change.moveStories } : {}),
            })
          : undefined;
      return c.json({ ...engine.settings(), ...(moved ? { moved } : {}) });
    } catch (e) {
      if (!isEngineError(e)) throw e;
      return c.json(toApiError(e), 400);
    }
  });

  app.get("/api/browse", async (c) =>
    c.json({
      ...listDir(c.req.query("path"), engine.store.recentRepos()),
      cwdRepo: await cwdRepo(),
    } satisfies DirListing),
  );
  app.get("/api/repo", async (c) => c.json(await repoSummary(c.req.query("path"))));
  app.get("/api/repo/rev", async (c) =>
    c.json(await repoRev(c.req.query("path"), c.req.query("ref") ?? "")),
  );
  app.get("/api/repo/log", async (c) =>
    c.json(
      await repoLog(
        c.req.query("path"),
        c.req.query("ref") || "HEAD",
        Number(c.req.query("limit") ?? 50),
        Number(c.req.query("skip") ?? 0),
      ),
    ),
  );

  app.get("/api/providers", async (c) => {
    const r = engine.runner;
    return c.json([{ ...r.info, status: await r.status() }]);
  });

  app.get("/api/stories", (c) => c.json(library(engine, jobs) satisfies LibraryItem[]));

  app.get("/api/stories/:id", (c) => {
    const id = c.req.param("id");
    if (!STORY_ID.test(id)) return c.json(error("NOT_FOUND", "No such story"), 404);
    const saved = engine.store.loadStory(id);
    const running = jobs.forStory(id);
    // a run left waiting for consent (nothing told yet) doesn't hide the story already told
    if (running && !(saved && running.status === "needs-consent"))
      return c.json({ status: "running", jobId: running.id } satisfies StoryPending, 202);
    if (saved) return c.json(saved);
    return c.json(error("NOT_FOUND", "No such story"), 404);
  });

  app.delete("/api/stories/:id", (c) => {
    const id = c.req.param("id");
    if (!STORY_ID.test(id)) return c.json(error("NOT_FOUND", "No such story"), 404);
    if (jobs.forStory(id))
      return c.json(
        error("CONFLICT", "This story is still being told.", "Stop it first, then delete it."),
        409,
      );
    engine.store.deleteStory(id);
    return c.body(null, 204);
  });

  app.post("/api/stories", async (c) => {
    const body = CreateStoryRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(error("INPUT_INVALID", "Expected {input: string}"), 400);
    // a mistyped input is answered here, on the page it was typed on, before any job
    let source: SourceRef;
    try {
      source = await checkRequest(body.data);
    } catch (e) {
      if (!isEngineError(e)) throw e;
      return c.json(toApiError(e), 400);
    }
    const job = jobs.start(body.data, source);
    return c.json({ jobId: job.id }, 202);
  });

  // a GitHub change looked for in a repository the user already has, by its
  // commit ids (nothing is cloned or fetched); the browser confirms, then starts a run
  app.post("/api/locate", async (c) => {
    const body = LocateRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(error("INPUT_INVALID", "Expected {source, folder}"), 400);
    try {
      return c.json(
        (await engine.locate(body.data.source, body.data.folder)) satisfies LocatedChange,
      );
    } catch (e) {
      if (!isEngineError(e)) throw e;
      return c.json(toApiError(e), e.code === "INPUT_INVALID" ? 400 : 404);
    }
  });

  // exported pages in watched folders, opened by the id they were listed with
  app.get("/api/pages", async (c) =>
    c.json((await pages.list(engine.store.exportFolders())) satisfies ExportPageList),
  );
  app.post("/api/pages/:id/open", async (c) => {
    const id = c.req.param("id");
    if (!PAGE_ID.test(id)) return c.json(error("NOT_FOUND", "No such page"), 404);
    let opened: boolean;
    try {
      opened = await pages.open(id, engine.store.exportFolders());
    } catch (e) {
      return c.json(
        error(
          "OPEN_FAILED",
          `The page could not be opened: ${(e as Error).message}`,
          "Open the file from its folder instead.",
        ),
        500,
      );
    }
    if (!opened)
      return c.json(
        error(
          "NOT_FOUND",
          "This page was moved, changed or deleted",
          "The list of exported pages is up to date again.",
        ),
        404,
      );
    return c.body(null, 204);
  });

  app.get("/api/stories/:id/questions", (c) => {
    const id = c.req.param("id");
    if (!STORY_ID.test(id)) return c.json(error("NOT_FOUND", "No such story"), 404);
    return c.json(engine.store.answers(id));
  });

  // the offline page made here has no precomputed highlighting; the reader's Export adds it
  app.get("/api/stories/:id/export", (c) => {
    const id = c.req.param("id");
    if (!STORY_ID.test(id)) return c.json(error("NOT_FOUND", "No such story"), 404);
    const saved = engine.store.loadStory(id);
    if (!saved) return c.json(error("NOT_FOUND", "No such story"), 404);
    const format = c.req.query("format") ?? "md";
    if (format !== "md" && format !== "json" && format !== "html")
      return c.json(error("INPUT_INVALID", "The format is md, json or html"), 400);
    const answers =
      c.req.query("qa") === "0"
        ? []
        : engine.store.answers<Answer>(id).filter((a) => a.status === "done");
    const headers = {
      "content-disposition": `attachment; filename="${exportFileName(saved.story, format, engine.store.exportName())}"`,
      "cache-control": "no-store",
    };
    if (format === "md")
      return c.body(storyToMarkdown(saved.story, saved.bundle, { answers }), 200, {
        ...headers,
        "content-type": "text/markdown; charset=utf-8",
      });
    if (format === "json")
      return c.body(storyJson(saved.story, saved.bundle), 200, {
        ...headers,
        "content-type": "application/json; charset=utf-8",
      });
    let template: string;
    try {
      if (!opts.webRoot) throw new Error("no reader");
      template = readFileSync(join(opts.webRoot, "export", "reader.html"), "utf8");
    } catch {
      return c.json(
        error("NOT_BUILT", "The offline reader isn't built", "Run `pnpm build:web`."),
        503,
      );
    }
    const envelope = buildEnvelope({ ...saved, answers, exportedBy: "engine" });
    const fontCss = houseFontCss(opts.webRoot);
    return c.body(renderExportHtml(template, envelope, fontCss ? { fontCss } : {}), 200, {
      ...headers,
      "content-type": "text/html; charset=utf-8",
    });
  });

  app.post("/api/stories/:id/questions", async (c) => {
    const id = c.req.param("id");
    if (!STORY_ID.test(id)) return c.json(error("NOT_FOUND", "No such story"), 404);
    const body = QuestionRequest.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(error("INPUT_INVALID", "Expected {question: string}"), 400);
    return c.json(questions.ask(id, body.data), 202);
  });

  app.get("/api/answers/:id/events", (c) => {
    const id = c.req.param("id");
    if (!JOB_ID.test(id) || !questions.get(id))
      return c.json(error("NOT_FOUND", "No such answer"), 404);
    return streamSSE(c, async (stream) => {
      const queue: AnswerEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = questions.subscribe(id, (e) => {
        queue.push(e);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe?.();
        wake?.();
      });
      try {
        while (!stream.aborted) {
          while (queue.length) {
            const e = queue.shift()!;
            await stream.writeSSE({ event: e.type, data: JSON.stringify(e) });
            if (e.type === "done" || e.type === "error") return;
          }
          await new Promise<void>((r) => {
            wake = r;
            setTimeout(r, 15_000);
          });
          wake = null;
          if (!queue.length && !stream.aborted) await stream.write(": keep-alive\n\n");
        }
      } finally {
        unsubscribe?.();
      }
    });
  });

  app.get("/api/jobs", (c) => c.json(jobs.list()));

  app.get("/api/jobs/:id", (c) => {
    const job = JOB_ID.test(c.req.param("id")) ? jobs.get(c.req.param("id")) : undefined;
    if (!job) return c.json(error("NOT_FOUND", "No such job"), 404);
    return c.json({
      id: job.id,
      input: job.input,
      status: job.status,
      storyId: job.storyId,
      createdAt: job.createdAt,
      ...(job.source ? { source: job.source } : {}),
      ...(job.change ? { change: job.change } : {}),
      models: engine.runModels(job.models),
      // started from the browser, so "Try again" can start it again
      retryable: !!job.request,
      events: job.events,
    });
  });

  // consent and cached stages are kept
  app.post("/api/jobs/:id/retry", async (c) => {
    const id = c.req.param("id");
    const body = z
      .object({ allowLarge: z.boolean().optional(), cloneLarge: z.boolean().optional() })
      .safeParse(await c.req.json().catch(() => ({})));
    if (!body.success)
      return c.json(
        error("INPUT_INVALID", "Expected {allowLarge?: boolean, cloneLarge?: boolean}"),
        400,
      );
    const job = JOB_ID.test(id) ? jobs.retry(id, body.data) : undefined;
    if (job === undefined)
      return c.json(
        error(
          "NOT_FOUND",
          "This run belongs to an earlier launch of himyc.",
          "Finished stories are in your library.",
        ),
        404,
      );
    if (job === null)
      return c.json(
        error(
          "CONFLICT",
          "This run can't be started again from here.",
          "Runs started in a terminal are started again there; a run still going can be stopped first.",
        ),
        409,
      );
    return c.json({ jobId: job.id }, 202);
  });

  app.delete("/api/jobs/:id", (c) => {
    const id = c.req.param("id");
    const gone = JOB_ID.test(id) ? jobs.dismiss(id) : undefined;
    if (gone === undefined) return c.json(error("NOT_FOUND", "No such job"), 404);
    if (!gone)
      return c.json(error("CONFLICT", "This story is still being told.", "Stop it first."), 409);
    return c.body(null, 204);
  });

  app.post("/api/jobs/:id/consent", async (c) => {
    const body = z.object({ accept: z.boolean() }).safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json(error("INPUT_INVALID", "Expected {accept: boolean}"), 400);
    if (!jobs.consent(c.req.param("id"), body.data.accept))
      return c.json(error("CONFLICT", "This job isn't waiting for consent"), 409);
    return c.body(null, 204);
  });

  app.post("/api/jobs/:id/cancel", (c) =>
    jobs.cancel(c.req.param("id"))
      ? c.body(null, 204)
      : c.json(error("CONFLICT", "This job isn't running"), 409),
  );

  // SSE: past events first, then live ones, until done or error
  app.get("/api/jobs/:id/events", (c) => {
    const id = c.req.param("id");
    const job = JOB_ID.test(id) ? jobs.get(id) : undefined;
    if (!job) return c.json(error("NOT_FOUND", "No such job"), 404);
    return streamSSE(c, async (stream) => {
      const queue: JobEvent[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = jobs.subscribe(id, (e) => {
        queue.push(e);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });
      let n = 0;
      try {
        while (!stream.aborted) {
          while (queue.length) {
            const e = queue.shift()!;
            await stream.writeSSE({ event: e.type, data: JSON.stringify(e), id: String(n++) });
            if (e.type === "done" || e.type === "error") return;
          }
          await new Promise<void>((r) => {
            wake = r;
            setTimeout(r, 15_000); // keep-alive tick
          });
          wake = null;
          if (!queue.length && !stream.aborted) await stream.write(": keep-alive\n\n");
        }
      } finally {
        unsubscribe();
      }
    });
  });

  app.all("/api/*", (c) => c.json(error("NOT_FOUND", "No such endpoint"), 404));
  app.onError((e, c) => {
    const body = toApiError(e);
    const status =
      body.code === "INPUT_INVALID" ? 400 : body.code === "SOURCE_NOT_FOUND" ? 404 : 500;
    return c.json(body, status);
  });
  app.use("*", serveWeb(opts.webRoot));
  return app;
}
