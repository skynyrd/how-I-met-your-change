import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { buildEnvelope, renderExportHtml } from "@himyc/export";
import {
  ChangeStory,
  DiffBundle,
  EXPORT_GENERATOR_META,
  EXPORT_TEMPLATE_SLOTS,
} from "@himyc/schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkFolders,
  ExportPages,
  MAX_WATCHED_FOLDERS,
  openWithSystem,
  pageId,
} from "../src/pages";

const raw = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
);
const TEMPLATE = `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head>${EXPORT_GENERATOR_META}<title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`;

function page(id: string) {
  const story = ChangeStory.parse({ ...raw.story, id });
  return renderExportHtml(
    TEMPLATE,
    buildEnvelope({ story, bundle: DiffBundle.parse(raw.bundle), exportedBy: "engine" }),
    {},
  );
}

describe("checkFolders", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-folders-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("refuses blank entries", () => {
    expect(() => checkFolders([], ["  "])).toThrow(
      expect.objectContaining({ code: "INPUT_INVALID", message: "Type the path of a folder" }),
    );
  });

  it("expands ~ and keeps the order, without duplicates", () => {
    const a = join(dir, "a");
    mkdirSync(a);
    expect(checkFolders([], [a, "~", `${a}/`, a])).toEqual([a, homedir()]);
  });

  it("keeps a saved folder exactly as it was, even when it is gone", () => {
    const gone = join(dir, "unplugged-drive");
    expect(checkFolders([gone], [gone])).toEqual([gone]);
    // but the same missing path is not accepted as a new folder
    expect(() => checkFolders([], [gone])).toThrow(
      expect.objectContaining({ hint: expect.stringContaining("~/Downloads") }),
    );
  });

  it(`watches at most ${MAX_WATCHED_FOLDERS} folders`, () => {
    const many = Array.from({ length: MAX_WATCHED_FOLDERS + 1 }, (_, i) => {
      const p = join(dir, `f${i}`);
      mkdirSync(p);
      return p;
    });
    expect(checkFolders([], many.slice(0, MAX_WATCHED_FOLDERS))).toHaveLength(MAX_WATCHED_FOLDERS);
    expect(() => checkFolders([], many)).toThrow(
      expect.objectContaining({ code: "INPUT_INVALID", hint: "Remove a folder first." }),
    );
  });
});

describe("ExportPages", () => {
  let data: string;
  let folder: string;
  beforeEach(() => {
    data = mkdtempSync(join(tmpdir(), "himyc-pages-data-"));
    folder = mkdtempSync(join(tmpdir(), "himyc-pages-folder-"));
    writeFileSync(join(folder, "story.html"), page("1111111111111111"));
  });
  afterEach(() => {
    rmSync(data, { recursive: true, force: true });
    rmSync(folder, { recursive: true, force: true });
  });

  it("skips a folder named like a page, and .htm pages count too", async () => {
    mkdirSync(join(folder, "not-a-page.html"));
    writeFileSync(join(folder, "OLD.HTM"), page("2222222222222222"));
    const l = await new ExportPages(data).list([folder]);
    expect(l.pages.map((p) => p.fileName).sort()).toEqual(["OLD.HTM", "story.html"]);
  });

  it("opens a page by id after a restart, listing the folders again first", async () => {
    const opened: string[] = [];
    const id = pageId(join(folder, "story.html"));
    const fresh = new ExportPages(data, async (p) => void opened.push(p));
    expect(await fresh.open(id, [folder])).toBe(true);
    expect(opened).toEqual([join(folder, "story.html")]);
  });

  it("opens nothing in a folder that is not watched, even with a valid id", async () => {
    const opened: string[] = [];
    const pages = new ExportPages(data, async (p) => void opened.push(p));
    const [listed] = (await pages.list([folder])).pages;
    expect(await pages.open(listed!.id, [])).toBe(false);
    expect(opened).toEqual([]);
  });

  it("opens nothing that was deleted since it was listed", async () => {
    const opened: string[] = [];
    const pages = new ExportPages(data, async (p) => void opened.push(p));
    const [listed] = (await pages.list([folder])).pages;
    rmSync(join(folder, "story.html"));
    expect(await pages.open(listed!.id, [folder])).toBe(false);
    expect(opened).toEqual([]);
  });

  it("drops files that are gone from the index", async () => {
    const pages = new ExportPages(data);
    await pages.list([folder]);
    const indexPath = join(data, "pages-index.json");
    expect(Object.keys(JSON.parse(readFileSync(indexPath, "utf8")).items)).toHaveLength(1);
    rmSync(join(folder, "story.html"));
    await pages.list([folder]);
    expect(JSON.parse(readFileSync(indexPath, "utf8")).items).toEqual({});
  });

  it("ignores an index from another version", async () => {
    writeFileSync(
      join(data, "pages-index.json"),
      JSON.stringify({
        version: -1,
        items: {
          [join(folder, "story.html")]: { stamp: "x", card: { story: { title: "stale" } } },
        },
      }),
    );
    const l = await new ExportPages(data).list([folder]);
    expect(l.pages[0]!.story.title).not.toBe("stale");
  });

  it("treats a page whose data is corrupt, or missing, as not a page", async () => {
    const good = page("3333333333333333");
    // cut the story data short: the JSON no longer parses
    const broken = good.replace(/(id="[^"]+">)([^<]{40})[^<]*(<\/script>)/, "$1$2$3");
    expect(broken).not.toBe(good);
    writeFileSync(join(folder, "broken.html"), broken);
    writeFileSync(join(folder, "header-only.html"), `${EXPORT_GENERATOR_META}<p>no data</p>`);
    const l = await new ExportPages(data).list([folder]);
    expect(l.pages.map((p) => p.fileName)).toEqual(["story.html"]);
  });
});

describe.skipIf(process.platform !== "linux")("openWithSystem (with a fake xdg-open)", () => {
  let bin: string;
  let path: string | undefined;
  beforeEach(() => {
    bin = mkdtempSync(join(tmpdir(), "himyc-open-bin-"));
    path = process.env.PATH;
  });
  afterEach(() => {
    process.env.PATH = path;
    rmSync(bin, { recursive: true, force: true });
  });

  it("hands the path to the opener as one argument, with no shell", async () => {
    const out = join(bin, "args.txt");
    const fake = join(bin, "xdg-open");
    writeFileSync(fake, `#!/bin/sh\nprintf '%s\\n' "$#" "$1" > "${out}"\n`);
    chmodSync(fake, 0o755);
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    const tricky = join(bin, "a page; touch pwned $(id).html");
    await openWithSystem(tricky);
    for (let i = 0; i < 100 && !existsSync(out); i++) await new Promise((r) => setTimeout(r, 20));
    expect(readFileSync(out, "utf8")).toBe(`1\n${tricky}\n`);
    expect(existsSync(join(process.cwd(), "pwned"))).toBe(false);
  });

  it("rejects when there is no opener", async () => {
    process.env.PATH = bin;
    await expect(openWithSystem("/x.html")).rejects.toMatchObject({ code: "ENOENT" });
  });
});
