import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { buildEnvelope, renderExportHtml } from "@himyc/export";
import { FakeRunner } from "@himyc/models";
import {
  ChangeStory,
  DiffBundle,
  EXPORT_GENERATOR_META,
  EXPORT_TEMPLATE_SLOTS,
  type ExportPageList,
  type SettingsResponse,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { describe, expect, it } from "vitest";
import { createApp, Engine, JobRunner } from "../src";

const TOKEN = "test-token-0123456789";
const PORT = 4323;

const raw = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
);
const TEMPLATE = `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head>${EXPORT_GENERATOR_META}<title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`;

/** An offline page as the engine writes it (gzipped data with `compressAbove: 0`). */
function page(id: string, headline: string, exportedAt: string, compressAbove?: number) {
  const story = ChangeStory.parse({ ...raw.story, id, headline });
  const envelope = buildEnvelope({
    story,
    bundle: DiffBundle.parse(raw.bundle),
    exportedBy: "engine",
    exportedAt,
  });
  return renderExportHtml(TEMPLATE, envelope, compressAbove === undefined ? {} : { compressAbove });
}

function setup() {
  const store = new Store(mkdtempSync(join(tmpdir(), "himyc-pages-")));
  const engine = new Engine({ store, runner: new FakeRunner(() => ({ value: {} })) });
  const opened: string[] = [];
  const app = createApp({
    engine,
    jobs: new JobRunner(engine),
    token: TOKEN,
    port: () => PORT,
    openFile: async (path) => {
      opened.push(path);
    },
  });
  const call = (path: string, init: { method?: string; body?: unknown } = {}) =>
    app.request(
      new Request(`http://127.0.0.1:${PORT}${path}`, {
        method: init.method ?? "GET",
        headers: {
          host: `127.0.0.1:${PORT}`,
          authorization: `Bearer ${TOKEN}`,
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      }),
    );
  const list = async () => (await (await call("/api/pages")).json()) as ExportPageList;
  const watch = (exportFolders: string[]) =>
    call("/api/settings", { method: "PUT", body: { exportFolders } });
  const open = (id: string) => call(`/api/pages/${id}/open`, { method: "POST" });
  return { app, store, opened, call, list, watch, open };
}

/** A folder with two pages from himyc and the files around them that aren't. */
function folderWithPages() {
  const dir = mkdtempSync(join(tmpdir(), "himyc-downloads-"));
  writeFileSync(
    join(dir, "shop-pr482-story.html"),
    page("1111111111111111", "Retries carry a key", "2026-10-05T10:00:00Z"),
  );
  writeFileSync(
    join(dir, "shop-pr483-story.html"),
    page("2222222222222222", "Refunds wait for the bank", "2026-10-06T10:00:00Z", 0),
  );
  writeFileSync(join(dir, "notes.html"), "<!doctype html><title>notes</title><p>hello</p>");
  // the generator line without story data
  writeFileSync(join(dir, "template.html"), TEMPLATE);
  writeFileSync(join(dir, "story.json"), "{}");
  writeFileSync(join(dir, ".hidden.html"), page("3333333333333333", "Hidden", "2026-10-07"));
  mkdirSync(join(dir, "older"));
  writeFileSync(join(dir, "older", "inner.html"), page("4444444444444444", "Inner", "2026-10-07"));
  return dir;
}

describe("exported pages in watched folders (Epic 16 D16.7)", () => {
  it("lists nothing, and offers a folder, until one is watched", async () => {
    const { list, store } = setup();
    const l = await list();
    expect(l.folders).toEqual([]);
    expect(l.pages).toEqual([]);
    expect(store.exportFolders()).toEqual([]);
  });

  it("lists the pages himyc exported in a watched folder, newest first", async () => {
    const { list, watch } = setup();
    const dir = folderWithPages();
    const res = await watch([dir]);
    expect(res.status).toBe(200);
    expect(((await res.json()) as SettingsResponse).exportFolders).toEqual([dir]);

    const l = await list();
    expect(l.suggested).toBeUndefined();
    expect(l.folders).toEqual([{ path: dir, name: basename(dir), readable: true }]);
    // not the other .html files, hidden files or subfolders
    expect(l.pages.map((p) => p.fileName)).toEqual([
      "shop-pr483-story.html",
      "shop-pr482-story.html",
    ]);
    const [gzipped, plain] = l.pages;
    expect(gzipped!.story.title).toBe("Refunds wait for the bank");
    expect(plain).toMatchObject({
      folder: dir,
      exportedAt: "2026-10-05T10:00:00Z",
      story: { id: "1111111111111111", title: "Retries carry a key", sourceLabel: "PR #482" },
    });
    expect(plain!.id).toMatch(/^[0-9a-f]{16}$/);
    expect(plain!.size).toBeGreaterThan(1000);
  });

  it("reads each file once while it is unchanged, and again when it changes", async () => {
    const { list, watch, store } = setup();
    const dir = folderWithPages();
    await watch([dir]);
    await list();
    const indexPath = join(store.root, "pages-index.json");
    const index = JSON.parse(readFileSync(indexPath, "utf8"));
    expect(Object.keys(index.items)).toHaveLength(4); // the four .html files directly in it
    // a card from the index is used as it is
    const key = join(dir, "shop-pr482-story.html");
    index.items[key].card.story.title = "From the index";
    writeFileSync(indexPath, JSON.stringify(index));
    expect((await list()).pages.map((p) => p.story.title)).toContain("From the index");
    // a changed file is read again
    writeFileSync(key, page("1111111111111111", "Rewritten", "2026-10-05T10:00:00Z"));
    expect((await list()).pages.map((p) => p.story.title)).toContain("Rewritten");
  });

  it("opens a listed page with the system's default app, by its id", async () => {
    const { list, watch, open, opened } = setup();
    const dir = folderWithPages();
    await watch([dir]);
    const [page] = (await list()).pages;
    const res = await open(page!.id);
    expect(res.status).toBe(204);
    expect(opened).toEqual([join(dir, "shop-pr483-story.html")]);
  });

  it("opens nothing that isn't a listed page from himyc", async () => {
    const { list, watch, open, opened } = setup();
    const dir = folderWithPages();
    await watch([dir]);
    const pages = (await list()).pages;
    for (const id of ["..", "0123456789abcdef", "x".repeat(16), "ABCDEF0123456789"])
      expect((await open(id)).status).toBe(404);

    // replaced by another file since it was listed
    writeFileSync(join(dir, "shop-pr482-story.html"), "<!doctype html><p>not a page</p>");
    const replaced = await open(pages.find((p) => p.fileName === "shop-pr482-story.html")!.id);
    expect(replaced.status).toBe(404);
    expect(((await replaced.json()) as { message: string }).message).toBe(
      "This page was moved, changed or deleted",
    );

    // its folder is no longer watched
    await watch([]);
    expect((await open(pages[0]!.id)).status).toBe(404);
    expect(opened).toEqual([]);
  });

  it("says when a watched folder can no longer be read, and keeps it", async () => {
    const { list, watch, store } = setup();
    const dir = folderWithPages();
    await watch([dir]);
    rmSync(dir, { recursive: true });
    const l = await list();
    expect(l.folders).toEqual([expect.objectContaining({ path: dir, readable: false })]);
    expect(l.pages).toEqual([]);
    // another change to the folders keeps it (it may come back, e.g. a drive)
    const other = mkdtempSync(join(tmpdir(), "himyc-other-"));
    expect((await watch([dir, other])).status).toBe(200);
    expect(store.exportFolders()).toEqual([dir, other]);
  });

  it("watches only folders that exist, by their absolute path", async () => {
    const { watch, store } = setup();
    const dir = mkdtempSync(join(tmpdir(), "himyc-watch-"));
    for (const [folders, message] of [
      [["Downloads"], "Use an absolute path"],
      [[join(dir, "missing")], `No folder at ${join(dir, "missing")}`],
      [[join(dir, "file.html")], `No folder at ${join(dir, "file.html")}`],
    ] as const) {
      writeFileSync(join(dir, "file.html"), "x");
      const res = await watch([...folders]);
      expect(res.status).toBe(400);
      expect(((await res.json()) as { message: string }).message).toBe(message);
    }
    expect(store.exportFolders()).toEqual([]);
    // the same folder twice, or with a trailing slash, is one
    expect((await watch([dir, `${dir}/`])).status).toBe(200);
    expect(store.exportFolders()).toEqual([dir]);
  });

  it("needs the launch token, like every /api route", async () => {
    const { app } = setup();
    for (const [method, path] of [
      ["GET", "/api/pages"],
      ["POST", "/api/pages/0123456789abcdef/open"],
    ] as const) {
      const res = await app.request(
        new Request(`http://127.0.0.1:${PORT}${path}`, {
          method,
          headers: { host: `127.0.0.1:${PORT}` },
        }),
      );
      expect(res.status).toBe(401);
    }
  });
});
