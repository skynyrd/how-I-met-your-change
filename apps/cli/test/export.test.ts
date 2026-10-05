import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ChangeStory,
  DiffBundle,
  EXPORT_TEMPLATE_SLOTS,
  ExportEnvelope,
  readExportData,
} from "@himyc/schema";
import { Store } from "@himyc/store";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { exportCommand, fileSize } from "../src/export";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const FIXTURE = join(root, "packages/fixtures/data/retry-idempotency.json");

describe("himyc export (Epic 16)", () => {
  let dir: string;
  let web: string;
  let env: Record<string, string>;
  const himyc = (...args: string[]) =>
    spawnSync(
      process.execPath,
      [join(root, "node_modules/tsx/dist/cli.mjs"), join(root, "apps/cli/src/main.ts"), ...args],
      {
        cwd: dir,
        encoding: "utf8",
        env: { ...process.env, NO_COLOR: "1", ...env },
        timeout: 60_000,
      },
    );

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-export-cli-"));
    copyFileSync(FIXTURE, join(dir, "story.json"));
    // a stand-in for the built offline reader (apps/web dist/export/reader.html) and its fonts
    web = join(dir, "web");
    mkdirSync(join(web, "export"), { recursive: true });
    mkdirSync(join(web, "assets"));
    writeFileSync(join(web, "index.html"), "<!doctype html>");
    writeFileSync(
      join(web, "export", "reader.html"),
      `<!doctype html>\n${EXPORT_TEMPLATE_SLOTS.html}<head><title>x</title>${EXPORT_TEMPLATE_SLOTS.fonts}</head><body>${EXPORT_TEMPLATE_SLOTS.data}<script type="module">1</script></body></html>`,
    );
    writeFileSync(
      join(web, "assets", "index-abc.css"),
      '@font-face{font-family:Inter Variable;font-style:normal;src:url(/assets/newsreader-latin.woff2)format("woff2-variations");unicode-range:U+??}@font-face{font-family:Lora Variable;src:url(/assets/lora.woff2)format("woff2")}',
    );
    writeFileSync(join(web, "assets", "newsreader-latin.woff2"), "WOFF2");
    writeFileSync(join(web, "assets", "lora.woff2"), "LORA");
    env = { HIMYC_DATA_DIR: join(dir, "data"), HIMYC_WEB_ROOT: web };
  });

  it("writes Markdown that fits a PR description, and says so before writing", () => {
    const r = himyc("export", "story.json", "--format", "md");
    expect(r.status).toBe(0);
    // the privacy summary comes first, like the reader's dialog
    expect(r.stderr).toMatch(/^Exporting Markdown:\n {2}Repository {2}acme\/shop on GitHub\n/);
    expect(r.stderr).toContain(
      "  Code        The code each step explains, from up to 11 changed files, and excerpts of 1 unchanged file",
    );
    expect(r.stderr).toMatch(
      / {2}Length {6}\d{2},\d{3} characters · fits a pull request description/,
    );
    expect(r.stderr).toContain("Anyone with this file can read this code.");
    expect(r.stderr.indexOf("Anyone with")).toBeLessThan(
      r.stderr.indexOf("Wrote shop-pr482-story.md"),
    );
    expect(readFileSync(join(dir, "shop-pr482-story.md"), "utf8")).toContain(
      "## 05 · Charging at most once",
    );
  });

  it("writes an offline page with the house fonts inside, and reads one back", () => {
    const r = himyc("export", "story.json", "-o", "page.html");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain(
      "  Code        11 changed files and 1 unchanged file read for context · 133 lines of code",
    );
    expect(r.stderr).toContain("  File        page.html (");
    const html = readFileSync(join(dir, "page.html"), "utf8");
    const data = readExportData(html)!;
    expect(ExportEnvelope.parse(JSON.parse(data.data)).exportedBy).toBe("cli");
    const fonts = /<style id="himyc-fonts">([^<]*)<\/style>/.exec(html)?.[1] ?? "";
    expect(fonts).toContain(
      `font-family:Inter Variable;font-style:normal;src: url(data:font/woff2;base64,${Buffer.from("WOFF2").toString("base64")}) format("woff2-variations")`,
    );
    expect(fonts).not.toContain("Lora");

    const back = himyc("export", "page.html", "--format", "json", "-o", "-");
    expect(back.status).toBe(0);
    expect(JSON.parse(back.stdout).story.id).toBe("fixture-retry-idempotency");
    // the story data says what else it carries
    expect(back.stderr).toContain("  Questions   Saved questions are not included");
    expect(back.stderr).toContain("  Also        Author names");
  });

  it("names the file as Settings say, unless -o says otherwise", () => {
    expect(himyc("settings", "--export-name", "{date}_{repo}-{title}").status).toBe(0);
    try {
      const r = himyc("export", "story.json", "--format", "md");
      expect(r.status).toBe(0);
      const name = "2026-09-23_shop-make-payment-retries-idempotent.md";
      expect(r.stderr).toContain(`  File        ${name} (`);
      expect(readFileSync(join(dir, name), "utf8")).toMatch(/^# /);
      const named = himyc("export", "story.json", "--format", "json", "-o", "mine.json");
      expect(named.stderr).toContain("Wrote mine.json");
    } finally {
      himyc("settings", "--export-name", "default");
    }
  });

  it("warns when the file name says another format", () => {
    const r = himyc("export", "story.json", "--format", "md", "-o", "notes.txt");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("! notes.txt ends in .txt, but the file is Markdown (md).");
    expect(readFileSync(join(dir, "notes.txt"), "utf8")).toMatch(/^# /);
  });

  it("finds a library story by the start of its id", () => {
    const raw = JSON.parse(readFileSync(FIXTURE, "utf8"));
    const store = new Store(join(dir, "data"));
    const bundle = DiffBundle.parse(raw.bundle);
    store.saveStory(ChangeStory.parse({ ...raw.story, id: "0123456789abcdef" }), bundle);
    store.saveStory(ChangeStory.parse({ ...raw.story, id: "0123ffff00000000" }), bundle);
    const one = himyc("export", "01234", "--format", "json", "-o", "-");
    expect(one.status).toBe(0);
    expect(JSON.parse(one.stdout).story.id).toBe("0123456789abcdef");
    const two = himyc("export", "0123", "--format", "json", "-o", "-");
    expect(two.status).toBe(1);
    expect(two.stderr).toContain("“0123” starts 2 stories");
    expect(two.stderr).toContain("0123456789abcdef");
  });

  it("explains what it can't export", () => {
    const missing = himyc("export", "fedcba9876543210");
    expect(missing.status).toBe(1);
    expect(missing.stderr).toContain("no such file");
    expect(missing.stderr).toContain("himyc ls");
    const format = himyc("export", "story.json", "--format", "pdf");
    expect(format.status).toBe(1);
    expect(format.stderr).toContain("Unknown export format");
    const help = himyc("export", "--help").stdout;
    expect(help).toContain("--format html|md|json");
    expect(help).toContain("--yes");
  });
});

describe("himyc export's sizes", () => {
  it("names a file's size as the reader's status line does", () => {
    expect(fileSize(200)).toBe("1 KB");
    expect(fileSize(58_416)).toBe("57 KB");
    expect(fileSize(1_282_000)).toBe("1.2 MB");
  });
});

describe("himyc export in a terminal", () => {
  const stderr: string[] = [];
  afterEach(() => {
    vi.restoreAllMocks();
    stderr.length = 0;
  });

  it("asks before writing, and writes nothing when the answer is no", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation((s) => {
      stderr.push(String(s));
      return true;
    });
    const dir = mkdtempSync(join(tmpdir(), "himyc-export-ask-"));
    const store = new Store(join(dir, "data"));
    const out = join(dir, "story.md");
    const questions: string[] = [];
    const run = (answer: boolean, yes = false) =>
      exportCommand(
        store,
        { target: FIXTURE, format: "md", output: out, qa: true, yes },
        {
          webRoot: () => undefined,
          confirm: async (q) => {
            questions.push(q);
            return answer;
          },
        },
      );
    expect(await run(false)).toBe(1);
    expect(questions).toEqual(["Write it? [y/N] "]);
    expect(existsSync(out)).toBe(false);
    expect(stderr.join("")).toContain("Anyone with this file can read this code.");
    expect(stderr.join("")).toContain("Nothing was written.");
    expect(await run(true)).toBe(0);
    expect(existsSync(out)).toBe(true);
    // --yes doesn't ask
    expect(await run(false, true)).toBe(0);
    expect(questions).toHaveLength(2);
  });
});
