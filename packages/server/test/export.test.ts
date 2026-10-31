import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FakeRunner } from "@himyc/models";
import {
  type Answer,
  ChangeStory,
  DiffBundle,
  EXPORT_TEMPLATE_SLOTS,
  ExportEnvelope,
  readExportData,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { describe, expect, it } from "vitest";
import { createApp, Engine, JobRunner } from "../src";

const TOKEN = "test-token-0123456789";
const PORT = 4322;
const ID = "0123456789abcdef";
const LOCAL = "00000000000b0f10";

function setup(withReader: boolean) {
  const raw = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
  );
  const story = ChangeStory.parse({ ...raw.story, id: ID });
  const store = new Store(mkdtempSync(join(tmpdir(), "himyc-export-")));
  store.saveStory(story, DiffBundle.parse(raw.bundle));
  store.saveStory(
    ChangeStory.parse({
      ...raw.story,
      id: LOCAL,
      source: { kind: "local-commit", repoPath: "/Users/me/Workspace/bolt", rev: "HEAD" },
      provenance: {
        ...raw.story.provenance,
        stages: [
          {
            name: "narrative",
            runner: "claude-code-cli",
            model: "opus",
            durationMs: 1,
            inputTokens: 10,
            costUsd: 0.01,
            cached: false,
          },
        ],
      },
    }),
    DiffBundle.parse(raw.bundle),
  );
  const saved: Answer = {
    id: "a1",
    storyId: ID,
    threadId: "step:c-C3",
    stepId: "c-C3",
    question: "Why check the table first?",
    answer: "Because a lost response doesn't mean a lost payment.",
    model: "claude-opus-5-5",
    createdAt: "2026-10-04T10:00:00Z",
    filesRead: [],
    status: "done",
  };
  store.saveAnswer(ID, saved);
  const web = mkdtempSync(join(tmpdir(), "himyc-web-"));
  writeFileSync(join(web, "index.html"), "<!doctype html><title>reader</title>");
  if (withReader) {
    mkdirSync(join(web, "export"));
    writeFileSync(
      join(web, "export", "reader.html"),
      `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head><title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`,
    );
  }
  const engine = new Engine({ store, runner: new FakeRunner(() => ({ value: {} })) });
  const app = createApp({
    engine,
    jobs: new JobRunner(engine),
    token: TOKEN,
    port: () => PORT,
    webRoot: web,
  });
  return (path: string, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) =>
    app.request(
      new Request(`http://127.0.0.1:${PORT}${path}`, {
        headers: { host: `127.0.0.1:${PORT}`, ...headers },
      }),
    );
}

describe("story export over HTTP (Epic 16)", () => {
  const get = setup(true);

  it("writes Markdown with the saved questions, as a download", async () => {
    const res = await get(`/api/stories/${ID}/export?format=md`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="shop-pr482-story.md"',
    );
    const md = await res.text();
    expect(md).toContain("## 05 · Charging at most once");
    expect(md).toContain("**Why check the table first?**");
    const without = await (await get(`/api/stories/${ID}/export?format=md&qa=0`)).text();
    expect(without).not.toContain("Why check the table first?");
  });

  it("writes {story, bundle} JSON", async () => {
    const res = await get(`/api/stories/${ID}/export?format=json`);
    expect(res.headers.get("content-disposition")).toContain("shop-pr482-story.json");
    const body = (await res.json()) as { story: unknown; bundle: unknown };
    expect(ChangeStory.parse(body.story).id).toBe(ID);
    expect(DiffBundle.safeParse(body.bundle).success).toBe(true);
  });

  it("fills the offline reader template", async () => {
    const res = await get(`/api/stories/${ID}/export?format=html`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    const data = readExportData(await res.text())!;
    const env = ExportEnvelope.parse(JSON.parse(data.data));
    expect(env.exportedBy).toBe("engine");
    expect(env.answers).toHaveLength(1);
    expect(env.tokens).toBeUndefined();
  });

  it("leaves the repository's path and the costs out of the offline page", async () => {
    const res = await get(`/api/stories/${LOCAL}/export?format=html`);
    expect(res.status).toBe(200);
    const html = await res.text();
    const env = ExportEnvelope.parse(JSON.parse(readExportData(html)!.data));
    expect(env.story.source).toMatchObject({ kind: "local-commit", repoPath: "bolt" });
    expect(html).not.toContain("/Users/me/Workspace");
    expect(html).not.toMatch(/costUsd|inputTokens/);
    // the story data keeps everything (the dialog says so)
    const json = await (await get(`/api/stories/${LOCAL}/export?format=json`)).text();
    expect(json).toContain("/Users/me/Workspace/bolt");
    expect(json).toContain("costUsd");
  });

  it("refuses unknown formats, ids and stories", async () => {
    expect((await get(`/api/stories/${ID}/export?format=pdf`)).status).toBe(400);
    expect((await get("/api/stories/..%2F..%2Fetc/export")).status).toBe(404);
    expect((await get("/api/stories/fedcba9876543210/export")).status).toBe(404);
  });

  it("hands the story's code only to the reader (token, same origin)", async () => {
    const path = `/api/stories/${ID}/export?format=md`;
    expect((await get(path, {})).status).toBe(401);
    expect((await get(path, { authorization: "Bearer wrong-token-0123456789" })).status).toBe(401);
    const cross = await get(path, {
      authorization: `Bearer ${TOKEN}`,
      origin: "https://evil.example",
    });
    expect(cross.status).toBe(403);
  });

  it("explains when the offline reader isn't built", async () => {
    const res = await setup(false)(`/api/stories/${ID}/export?format=html`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { hint: string }).hint).toContain("pnpm build:web");
  });
});
