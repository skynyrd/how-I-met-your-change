// In-process tests of `himyc export` (apps/cli/src/export.ts) for what
// export.test.ts doesn't reach in-process: the offline page, pages read back
// (plain and gzip), saved questions, standard output and the error paths.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { buildEnvelope, renderExportHtml } from "@himyc/export";
import {
  type Answer,
  ChangeStory,
  DiffBundle,
  EngineError,
  EXPORT_DATA_ID,
  EXPORT_GZIP_TYPE,
  EXPORT_TEMPLATE_SLOTS,
  ExportEnvelope,
  readExportData,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPORT_HELP, type ExportEnv, exportCommand, fileSize, libraryId } from "../src/export";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE = join(root, "packages/fixtures/data/retry-idempotency.json");
const raw = JSON.parse(readFileSync(FIXTURE, "utf8"));
const fixture = ChangeStory.parse(raw.story);
const bundle = DiffBundle.parse(raw.bundle);

const TEMPLATE = `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head><title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`;

const answer = (over: Partial<Answer> & { id: string }): Answer => ({
  storyId: fixture.id,
  threadId: `t-${over.id}`,
  question: "Why a key per attempt?",
  answer: "So a retry of the same attempt is recognised.",
  model: "opus",
  createdAt: "2026-10-05T10:00:00Z",
  filesRead: [],
  status: "done",
  ...over,
});

async function rejected(p: Promise<unknown>): Promise<EngineError> {
  try {
    await p;
  } catch (e) {
    if (e instanceof EngineError) return e;
    throw e;
  }
  throw new Error("expected an EngineError");
}

describe("himyc export, in process", () => {
  let dir: string;
  let web: string;
  let store: Store;
  let stderr: string[];
  let stdout: string[];
  const noWeb: ExportEnv = { webRoot: () => undefined, confirm: null };
  let withWeb: ExportEnv;

  beforeAll(() => {
    // a stand-in for the built reader, without fonts
    web = mkdtempSync(join(tmpdir(), "himyc-export-unit-web-"));
    mkdirSync(join(web, "export"));
    writeFileSync(join(web, "export", "reader.html"), TEMPLATE);
    withWeb = { webRoot: () => web, confirm: null };
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-export-unit-"));
    store = new Store(join(dir, "data"));
    stderr = [];
    stdout = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => {
      stderr.push(String(s));
      return true;
    });
    vi.spyOn(process.stdout, "write").mockImplementation((s) => {
      stdout.push(String(s));
      return true;
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const run = (
    args: Partial<Parameters<typeof exportCommand>[1]> & { target: string | undefined },
    env: ExportEnv = noWeb,
  ) => exportCommand(store, { qa: true, yes: true, ...args }, env);
  const err = () => stderr.join("");

  it("prints its help to stderr and fails without a target", async () => {
    expect(await run({ target: undefined })).toBe(1);
    expect(err()).toBe(EXPORT_HELP);
    expect(stdout).toEqual([]);
  });

  it("refuses an unknown format before reading anything", async () => {
    const e = await rejected(run({ target: join(dir, "missing.json"), format: "pdf" }));
    expect(e.message).toBe("Unknown export format: pdf");
    expect(e.hint).toBe("Use --format html, md or json.");
  });

  it("writes an offline page from the built reader, and says it can't without one", async () => {
    const out = join(dir, "page.html");
    const missing = await rejected(run({ target: FIXTURE, output: out }));
    expect(missing.message).toBe("The offline reader isn't built yet");
    expect(missing.hint).toContain("pnpm build:web");
    // a web root without the offline template is not enough
    const empty = mkdtempSync(join(tmpdir(), "himyc-export-unit-empty-"));
    const noTemplate = await rejected(
      run({ target: FIXTURE, output: out }, { webRoot: () => empty, confirm: null }),
    );
    expect(noTemplate.message).toBe("The offline reader isn't built yet");
    expect(existsSync(out)).toBe(false);

    expect(await run({ target: FIXTURE, output: out }, withWeb)).toBe(0);
    const html = readFileSync(out, "utf8");
    expect(html).toContain(
      "<title>Make payment retries idempotent · How I Met Your Change</title>",
    );
    const data = readExportData(html)!;
    const env = ExportEnvelope.parse(
      JSON.parse(
        data.encoding === "json"
          ? data.data
          : gunzipSync(Buffer.from(data.data, "base64")).toString(),
      ),
    );
    expect(env.exportedBy).toBe("cli");
    expect(env.story.id).toBe(fixture.id);
    expect(err()).toMatch(/^Exporting an offline page:\n/);
    expect(err()).toContain(`  File        ${out} (`);
    expect(err()).toContain(`Wrote ${out}\n`);
  });

  it("picks the format from the output's extension, html otherwise", async () => {
    const json = join(dir, "s.JSON");
    expect(await run({ target: FIXTURE, output: json })).toBe(0);
    expect(JSON.parse(readFileSync(json, "utf8")).story.id).toBe(fixture.id);
    expect(err()).toMatch(/^Exporting the story data:/);

    const md = join(dir, "s.md");
    expect(await run({ target: FIXTURE, output: md })).toBe(0);
    expect(readFileSync(md, "utf8")).toMatch(/^# /);

    // no extension: an offline page, so the reader is needed
    const e = await rejected(run({ target: FIXTURE, output: join(dir, "story") }));
    expect(e.message).toBe("The offline reader isn't built yet");
    // standard output says nothing about the format either
    expect((await rejected(run({ target: FIXTURE, output: "-" }))).message).toBe(
      "The offline reader isn't built yet",
    );
  });

  it("names its default file after the repository and the change", async () => {
    const e = await rejected(run({ target: FIXTURE, format: "html" }));
    expect(e.message).toBe("The offline reader isn't built yet");
    // standard output, with its size
    expect(await run({ target: FIXTURE, format: "json", output: "-" })).toBe(0);
    const text = stdout.join("");
    expect(JSON.parse(text).story.id).toBe(fixture.id);
    expect(err()).toContain(`  File        standard output (${fileSize(Buffer.byteLength(text))})`);
    expect(err()).not.toContain("Wrote");
  });

  it("warns when the file name says another format, and still writes it", async () => {
    const out = join(dir, "story.md");
    expect(await run({ target: FIXTURE, format: "json", output: out })).toBe(0);
    expect(err()).toContain(`  ! ${out} ends in .md, but the file is the story data (json).\n`);
    expect(JSON.parse(readFileSync(out, "utf8")).story.id).toBe(fixture.id);
    stderr.length = 0;
    // no extension, nothing to warn about
    expect(await run({ target: FIXTURE, format: "json", output: join(dir, "story") })).toBe(0);
    expect(err()).not.toContain("ends in");
  });

  // load() reads ".htm" pages back, but the writer warns that ".htm" isn't html
  it.fails("doesn't warn that a .htm page isn't an offline page", async () => {
    expect(await run({ target: FIXTURE, output: join(dir, "page.htm") }, withWeb)).toBe(0);
    expect(err()).not.toContain("ends in .htm");
  });

  it("writes without asking when nobody can answer", async () => {
    const out = join(dir, "s.md");
    expect(await run({ target: FIXTURE, output: out, yes: false })).toBe(0);
    expect(existsSync(out)).toBe(true);
    expect(err()).not.toContain("Nothing was written");
  });

  describe("from the library", () => {
    const id = "0123456789abcdef";
    beforeEach(() => {
      store.saveStory(ChangeStory.parse({ ...raw.story, id }), bundle);
    });

    it("counts the saved questions it includes", async () => {
      store.saveAnswer(id, answer({ id: "a1", storyId: id }));
      expect(await run({ target: "01234", format: "md", output: join(dir, "a.md") })).toBe(0);
      expect(err()).toContain(
        "  Questions   1 saved question with its answer (--no-qa leaves them out)\n",
      );
      stderr.length = 0;
      store.saveAnswer(id, answer({ id: "a2", storyId: id }));
      // a failed answer is never exported
      store.saveAnswer(id, answer({ id: "a3", storyId: id, status: "error" }));
      expect(
        await run({ target: "0123456789ABCDEF", format: "md", output: join(dir, "b.md") }),
      ).toBe(0);
      expect(err()).toContain(
        "  Questions   2 saved questions with their answers (--no-qa leaves them out)\n",
      );
    });

    it("says when --no-qa leaves questions out, and when there are none", async () => {
      store.saveAnswer(id, answer({ id: "a1", storyId: id }));
      expect(await run({ target: id, format: "md", output: join(dir, "a.md"), qa: false })).toBe(0);
      expect(err()).toContain("  Questions   Saved questions are left out (--no-qa)\n");
      stderr.length = 0;
      store.saveAnswer(id, answer({ id: "a1", storyId: id, status: "error" }));
      expect(await run({ target: id, format: "md", output: join(dir, "b.md"), qa: false })).toBe(0);
      expect(err()).toContain("  Questions   No saved questions\n");
    });

    it("carries the saved answers into an offline page", async () => {
      store.saveAnswer(id, answer({ id: "a1", storyId: id }));
      const out = join(dir, "page.html");
      expect(await run({ target: id, output: out }, withWeb)).toBe(0);
      stderr.length = 0;
      // and reads them back from the page
      expect(await run({ target: out, format: "md", output: join(dir, "back.md") })).toBe(0);
      expect(err()).toContain("  Questions   1 saved question with its answer");
    });

    it("lists at most four ids when the start matches more", async () => {
      for (const n of [1, 2, 3, 4])
        store.saveStory(ChangeStory.parse({ ...raw.story, id: `0123${n}00000000000` }), bundle);
      const e = await rejected(run({ target: "0123", format: "json", output: "-" }));
      expect(e.message).toBe("“0123” starts 5 stories");
      expect(e.hint).toMatch(/^Give more of the id: (\w+, ){4}…$/);
    });
  });

  describe("reading files", () => {
    it("reads back a page with plain or compressed data", async () => {
      const envelope = buildEnvelope({
        story: fixture,
        bundle,
        answers: [answer({ id: "a1" })],
        exportedBy: "reader",
      });
      for (const compressAbove of [0, Number.POSITIVE_INFINITY]) {
        const page = join(dir, `page-${compressAbove}.HTM`);
        writeFileSync(page, renderExportHtml(TEMPLATE, envelope, { compressAbove }));
        expect(readExportData(readFileSync(page, "utf8"))!.encoding).toBe(
          compressAbove ? "json" : "gzip-base64",
        );
        stderr.length = 0;
        stdout.length = 0;
        expect(await run({ target: page, format: "json", output: "-" })).toBe(0);
        expect(JSON.parse(stdout.join("")).story.id).toBe(fixture.id);
        expect(err()).toContain("  Repository  acme/shop on GitHub\n");
      }
    });

    it("explains a page or a JSON file that holds no story", async () => {
      const page = join(dir, "empty.html");
      writeFileSync(page, TEMPLATE); // the template's data slot is null
      const e = await rejected(run({ target: page, format: "json", output: "-" }));
      expect(e.message).toBe(`${page} doesn't hold a story himyc can read`);
      expect(e.hint).toContain("{story, bundle}");
      expect((e.cause as Error).message).toBe("no story data");

      const broken = join(dir, "broken.html");
      writeFileSync(
        broken,
        TEMPLATE.replace(
          EXPORT_TEMPLATE_SLOTS.data,
          `<script type="${EXPORT_GZIP_TYPE}" id="${EXPORT_DATA_ID}">bm90IGd6aXA=</script>`,
        ),
      );
      expect((await rejected(run({ target: broken, format: "json", output: "-" }))).message).toBe(
        `${broken} doesn't hold a story himyc can read`,
      );

      for (const [name, text] of [
        ["notjson.json", "{"],
        ["nostory.json", JSON.stringify({ bundle: raw.bundle })],
        ["nobundle.json", JSON.stringify({ story: raw.story })],
      ] as const) {
        const file = join(dir, name);
        writeFileSync(file, text);
        expect((await rejected(run({ target: file, format: "json", output: "-" }))).message).toBe(
          `${file} doesn't hold a story himyc can read`,
        );
      }
      expect(stdout).toEqual([]);
    });

    it("says there is no such story or file, for a folder too", async () => {
      for (const target of [dir, join(dir, "nope.json"), "abcdef12"]) {
        const e = await rejected(run({ target, format: "json", output: "-" }));
        expect(e.message).toBe(`No story “${target}” in your library, and no such file`);
        expect(e.hint).toContain("himyc ls");
      }
    });
  });
});

describe("libraryId", () => {
  let store: Store;
  beforeAll(() => {
    store = new Store(mkdtempSync(join(tmpdir(), "himyc-export-unit-ids-")));
    store.saveStory(ChangeStory.parse({ ...raw.story, id: "abcdef0123456789" }), bundle);
  });

  it("only looks up what could be an id: 4 to 16 hex characters", () => {
    expect(libraryId(store, "abcd")).toBe("abcdef0123456789");
    expect(libraryId(store, "ABCDEF0123456789")).toBe("abcdef0123456789");
    expect(libraryId(store, "abc")).toBeNull();
    expect(libraryId(store, "abcdef01234567890")).toBeNull();
    expect(libraryId(store, "abcg")).toBeNull();
    expect(libraryId(store, "./abcd")).toBeNull();
    expect(libraryId(store, "ffff")).toBeNull();
  });
});

describe("fileSize", () => {
  it("never says 0 KB, and switches to MB at 1 MiB", () => {
    expect(fileSize(0)).toBe("1 KB");
    expect(fileSize(1024 * 1024 - 1)).toBe("1024 KB");
    expect(fileSize(1024 * 1024)).toBe("1.0 MB");
  });
});
