import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  type Answer,
  ChangeStory,
  DiffBundle,
  EXPORT_COMPRESS_ABOVE,
  ExportEnvelope,
  readExportData,
} from "@himyc/schema";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StoryModel } from "../src/data/model";
import { decodeExportData } from "../src/data/source";
import {
  currentTheme,
  download,
  fmtSize,
  offlinePage,
  storyData,
  storyDiagrams,
} from "../src/export/build";
import { themeFontCss } from "../src/export/fonts";

const raw = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../../../packages/fixtures/data/retry-idempotency.json"),
    "utf8",
  ),
);
const model = new StoryModel(ChangeStory.parse(raw.story), DiffBundle.parse(raw.bundle));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("sizes in the export menu", () => {
  it("in bytes, kilobytes and megabytes", () => {
    expect(fmtSize(0)).toBe("0 B");
    expect(fmtSize(1023)).toBe("1023 B");
    expect(fmtSize(1024)).toBe("1 KB");
    expect(fmtSize(1536)).toBe("2 KB");
    expect(fmtSize(1024 * 1024)).toBe("1.0 MB");
    expect(fmtSize(1.5 * 1024 * 1024)).toBe("1.5 MB");
  });
});

describe("the theme an export opens in", () => {
  const page = (attr: string | null, dark: boolean) => {
    vi.stubGlobal("document", { documentElement: { getAttribute: () => attr } });
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q === "(prefers-color-scheme: dark)" && dark,
    }));
  };

  it("is the one chosen, or Auto resolved to day or night", () => {
    page("dark", false);
    expect(currentTheme()).toBe("dark");
    page(null, true);
    expect(currentTheme()).toBe("dark");
    page(null, false);
    expect(currentTheme()).toBe("light");
  });
});

describe("saving files", () => {
  it("writes the story data as himyc --out does", async () => {
    const blob = storyData(model);
    expect(blob.type).toBe("application/json");
    const text = await blob.text();
    expect(text.startsWith('{\n  "story": {')).toBe(true);
    expect(JSON.parse(text).bundle.inventory.stats).toEqual(raw.bundle.inventory.stats);
  });

  it("downloads through a hidden link, and frees the blob URL a minute later", () => {
    vi.useFakeTimers();
    const link = {
      href: "",
      download: "",
      rel: "",
      hidden: false,
      click: vi.fn(),
      remove: vi.fn(),
    };
    const append = vi.fn();
    vi.stubGlobal("document", { createElement: () => link, body: { append } });
    const revoke = vi.fn();
    vi.stubGlobal(
      "URL",
      Object.assign(class extends URL {}, {
        createObjectURL: () => "blob:x/1",
        revokeObjectURL: revoke,
      }),
    );
    download("story.html", new Blob(["x"]));
    expect(link).toMatchObject({
      href: "blob:x/1",
      download: "story.html",
      rel: "noopener",
      hidden: true,
    });
    expect(append).toHaveBeenCalledWith(link);
    expect(link.click).toHaveBeenCalledTimes(1);
    expect(link.remove).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(59_999);
    expect(revoke).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(revoke).toHaveBeenCalledWith("blob:x/1");
  });
});

describe("building an offline page in the browser (Epic 16)", () => {
  const TEMPLATE = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Reader</title>',
    '<style id="himyc-fonts"></style>',
    '<script type="application/json" id="himyc-export">null</script>',
    '</head><body><div id="root"></div><script type="module">start()</script></body></html>',
  ].join("");

  const answer = (id: string, o: Partial<Answer> = {}): Answer => ({
    id,
    storyId: model.story.id,
    threadId: id,
    stepId: "c-C1",
    question: "Why a key?",
    answer: "So a retry is harmless.",
    model: "sonnet",
    createdAt: "2026-10-01T00:00:00Z",
    filesRead: [],
    status: "done",
    ...o,
  });

  function serveTemplate(status = 200) {
    vi.stubEnv("DEV", false);
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      return new Response(status === 200 ? TEMPLATE : "missing", { status });
    });
    return asked;
  }

  it("fills the reader template with the story, its code colors, layouts and saved answers", async () => {
    const asked = serveTemplate();
    const said: string[] = [];
    const blob = await offlinePage(model, {
      theme: "dark",
      answers: [
        answer("a1"),
        answer("a2", { status: "error" }),
        answer("a3", { storyId: "another-story" }),
      ],
      onProgress: (w) => said.push(w),
    });
    expect(asked).toEqual(["/export/reader.html"]);
    expect(said).toEqual([
      "Highlighting the code",
      "Laying out the diagrams",
      "Adding the fonts",
      "Writing the file",
    ]);
    expect(blob.type).toBe("text/html;charset=utf-8");
    const html = await blob.text();
    expect(html).toContain('<html lang="en" data-theme="dark">');
    expect(html).toContain(`<title>${model.story.meta.title} · How I Met Your Change</title>`);
    // the app's script is untouched; no fonts could be read here, so none are added
    expect(html).toContain('<script type="module">start()</script>');
    expect(html).toContain('<style id="himyc-fonts"></style>');

    const data = readExportData(html)!;
    expect(data.encoding).toBe("json");
    const env = ExportEnvelope.parse(await decodeExportData("application/json", data.data));
    expect(env.exportedBy).toBe("reader");
    expect(env.theme).toBe("dark");
    expect(env.answers.map((a) => a.id)).toEqual(["a1"]);
    expect(env.story.id).toBe(model.story.id);
    // shareable: no e-mail addresses, no costs
    expect(JSON.stringify(env.story.meta)).not.toMatch(/"email"/);
    expect(JSON.stringify(env.story.provenance)).not.toMatch(/"costUsd"/);
    expect(Object.keys(env.tokens ?? {})).toContain("typescript");
    const flows = new Set(
      storyDiagrams(model.story)
        .filter((d) => d.kind !== "sequence")
        .map((d) => JSON.stringify([d.nodes, d.edges])),
    );
    expect(env.layouts?.length).toBeGreaterThan(0);
    expect(env.layouts!.length).toBeLessThanOrEqual(flows.size);
  });

  it("gzips a big story, and the page reads it back", async () => {
    serveTemplate();
    const long = answer("big", { answer: "x".repeat(EXPORT_COMPRESS_ABOVE + 10) });
    const html = await (await offlinePage(model, { theme: "light", answers: [long] })).text();
    const data = readExportData(html)!;
    expect(data.encoding).toBe("gzip-base64");
    expect(html.length).toBeLessThan(EXPORT_COMPRESS_ABOVE);
    const env = ExportEnvelope.parse(
      await decodeExportData("application/x-himyc+gzip-base64", data.data),
    );
    expect(env.answers[0]!.answer).toHaveLength(EXPORT_COMPRESS_ABOVE + 10);
  });

  it("says how to build the reader when its template is missing", async () => {
    serveTemplate(404);
    await expect(offlinePage(model, { theme: "light", answers: [] })).rejects.toThrow(
      "The offline reader isn't built yet. Run `pnpm build:web`, then try again.",
    );
  });
});

describe("the current theme's fonts, inlined (D16.2)", () => {
  class FakeFontFaceRule {
    constructor(readonly cssText: string) {}
  }
  const face = (family: string, url: string, extra = "") =>
    new FakeFontFaceRule(
      `@font-face { font-family: "${family}"; src: url("${url}") format("woff2"); ${extra}}`,
    );

  function page(sheets: { href: string | null; rules?: unknown[] }[], bytes: number) {
    vi.stubGlobal("CSSFontFaceRule", FakeFontFaceRule);
    vi.stubGlobal("location", { href: "http://localhost:4777/s/abc" });
    vi.stubGlobal("getComputedStyle", () => ({
      getPropertyValue: (v: string) =>
        ({
          "--font-serif": "",
          "--font-sans": '"Inter Variable", system-ui, sans-serif',
          "--font-mono": "'JetBrains Mono Variable', monospace",
        })[v] ?? "",
    }));
    vi.stubGlobal("document", {
      documentElement: {},
      styleSheets: sheets.map((s) =>
        s.rules
          ? { href: s.href, cssRules: s.rules }
          : {
              href: s.href,
              get cssRules() {
                throw new DOMException("cross-origin", "SecurityError");
              },
            },
      ),
    });
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      if (url.includes("missing")) return new Response("", { status: 404 });
      return new Response(new Uint8Array(bytes).fill(65), {
        headers: { "Content-Type": "application/octet-stream" },
      });
    });
    vi.stubGlobal(
      "FileReader",
      class {
        result: string | null = null;
        error: unknown = null;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        readAsDataURL(blob: Blob) {
          void blob.arrayBuffer().then((b) => {
            this.result = `data:application/octet-stream;base64,${Buffer.from(b).toString("base64")}`;
            this.onload?.();
          });
        }
      },
    );
    return fetched;
  }

  it("embeds the theme's families as WOFF2 data, resolved against their stylesheet", async () => {
    const fetched = page(
      [
        { href: null }, // another origin's sheet: unreadable, skipped
        {
          href: "http://localhost:4777/assets/index.css",
          rules: [
            { cssText: "body { margin: 0 }" },
            face("Inter Variable", "./inter-latin.woff2", "unicode-range: U+0000-00FF;"),
            face("Inter Variable", "./inter-cyrillic.woff2", "unicode-range: U+0400-045F;"),
            face("Newsreader", "./news.woff2"),
          ],
        },
        { href: null, rules: [face("JetBrains Mono Variable", "/fonts/mono.woff2")] },
      ],
      3,
    );
    const css = await themeFontCss();
    // only Latin faces of the families in use; relative URLs from each sheet (or the page)
    expect(fetched).toEqual([
      "http://localhost:4777/assets/inter-latin.woff2",
      "http://localhost:4777/fonts/mono.woff2",
    ]);
    const rules = css.split("\n");
    expect(rules).toHaveLength(2);
    for (const r of rules)
      expect(r).toContain('src: url(data:font/woff2;base64,QUFB) format("woff2")');
  });

  it("drops fonts that do not fit the budget (italics first), and those that fail to load", async () => {
    page(
      [
        {
          href: "http://localhost:4777/assets/index.css",
          rules: [
            face("Inter Variable", "./inter-italic.woff2", "font-style: italic;"),
            face("Inter Variable", "./inter.woff2"),
            face("JetBrains Mono Variable", "./missing.woff2"),
          ],
        },
      ],
      600,
    );
    const one = "data:font/woff2;base64,".length + 800; // 600 bytes in base64
    const css = await themeFontCss(one + 10);
    expect(css.split("\n")).toHaveLength(1);
    expect(css).not.toContain("italic");
    expect(await themeFontCss(2 * one)).toContain("font-style: italic");
    expect(await themeFontCss(10)).toBe("");
  });
});
