import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChangeStory,
  checkExportName,
  coversLatin,
  DEFAULT_EXPORT_NAME,
  DiffBundle,
  describeExportChange,
  describeExportRepo,
  EXPORT_FORMAT_VERSION,
  EXPORT_NAME_PRESETS,
  EXPORT_NAME_SAMPLE,
  type ExportNamed,
  exportAlsoText,
  exportCodeText,
  exportFileName,
  exportNameParts,
  exportPageCard,
  fontFaceInfo,
  fontFacesIn,
  HOUSE_FONTS,
  inlineFontRule,
  markdownFitText,
  PR_DESCRIPTION_LIMIT,
  pickFontFaces,
  type StageRecord,
  shareableStory,
  storyModelNames,
  storyModelsText,
} from "../src";

const raw = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"), "utf8"),
);
const fixture = ChangeStory.parse(raw.story);

const stage = (name: string, model: string, over: Partial<StageRecord> = {}): StageRecord => ({
  name,
  runner: "claude-code-cli",
  model,
  durationMs: 1,
  cached: false,
  ...over,
});

describe("who wrote an exported story", () => {
  it("names the writing models first, then the ones that sorted the changes", () => {
    const stages = [
      stage("triage:2", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
      stage("triage:1", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
      stage("narrative", "opus", { servedModel: "claude-opus-5-5" }),
      stage("synthesis", "claude-sonnet-5-5"),
      stage("hand", "-", { runner: "human" }),
      stage("cache", " "),
    ];
    expect(storyModelNames(stages)).toEqual({
      writing: ["Opus 5.5", "Sonnet 5.5"],
      sorting: ["Haiku 4.5"],
    });
    expect(storyModelsText(stages)).toBe("Opus 5.5 and Sonnet 5.5, changes sorted by Haiku 4.5");
    expect(storyModelsText([stage("narrative", "opus")])).toBe("Opus");
    expect(storyModelsText([stage("triage:1", "haiku")])).toBe("changes sorted by Haiku");
    expect(storyModelsText([stage("hand", "-", { runner: "human" })])).toBe("");
  });
});

describe("Markdown for a pull request description", () => {
  it("says whether it fits, the same way in the dialog and the CLI", () => {
    expect(PR_DESCRIPTION_LIMIT).toBe(65_536);
    expect(markdownFitText(58_790)).toBe("58,790 characters · fits a pull request description");
    expect(markdownFitText(65_536)).toBe("65,536 characters · fits a pull request description");
    expect(markdownFitText(124_318)).toBe(
      "124k characters, longer than a GitHub PR description allows (65,536)",
    );
  });
});

describe("what an offline page carries", () => {
  it("names the repository by its folder and drops costs and token counts", () => {
    const story = ChangeStory.parse({
      ...fixture,
      source: { kind: "local-range", repoPath: "C:\\code\\my app\\", base: "a", head: "b" },
      provenance: {
        ...fixture.provenance,
        stages: [
          stage("narrative", "opus", {
            inputTokens: 10,
            outputTokens: 5,
            costUsd: 0.01,
            costKind: "metered",
            effort: "high",
          }),
        ],
      },
    });
    const shared = ChangeStory.parse(shareableStory(story));
    expect(shared.source).toMatchObject({ repoPath: "my app" });
    expect(shared.provenance.stages[0]).toEqual(stage("narrative", "opus", { effort: "high" }));
    // GitHub sources have no local path to hide
    expect(shareableStory(fixture).source).toEqual(fixture.source);
  });

  it("keeps the authors' names (the page shows them) but not their emails", () => {
    const ann = { name: "Ann", email: "ann@example.com", login: "ann" };
    const story = ChangeStory.parse({
      ...fixture,
      meta: {
        ...fixture.meta,
        authors: [ann, { name: "Bo" }],
        commits: [{ sha: "a".repeat(40), subject: "Fix", author: ann, date: "2026-10-04" }],
      },
    });
    const shared = ChangeStory.parse(shareableStory(story));
    expect(shared.meta.authors).toEqual([{ name: "Ann", login: "ann" }, { name: "Bo" }]);
    expect(shared.meta.commits[0]).toEqual({
      sha: "a".repeat(40),
      subject: "Fix",
      author: { name: "Ann", login: "ann" },
      date: "2026-10-04",
    });
    expect(JSON.stringify(shared)).not.toContain("ann@example.com");
    // the story itself is untouched
    expect(story.meta.authors[0]!.email).toBe("ann@example.com");
  });

  it("describes the repository and the change for the privacy summary", () => {
    expect(describeExportRepo(fixture.source)).toBe("acme/shop on GitHub");
    expect(describeExportRepo({ kind: "local-commit", repoPath: "/w/bolt", rev: "HEAD" })).toBe(
      "bolt (a local repository)",
    );
    expect(describeExportChange(fixture)).toBe("pull request #482");
    const head = "85b44e2".padEnd(40, "c");
    expect(
      describeExportChange({
        source: { kind: "local-commit", repoPath: "/w/bolt", rev: "HEAD" },
        meta: { headSha: head },
      }),
    ).toBe("commit 85b44e2 (HEAD)");
    expect(
      describeExportChange({
        source: { kind: "local-range", repoPath: "/w/bolt", base: "main", head: "feat" },
      }),
    ).toBe("main…feat");
  });

  it("says what code each format carries, and what only the story data adds", () => {
    const bundle = DiffBundle.parse(
      JSON.parse(
        readFileSync(
          join(import.meta.dirname, "../../fixtures/data/retry-idempotency.json"),
          "utf8",
        ),
      ).bundle,
    );
    expect(exportCodeText(bundle, "html")).toBe(
      "11 changed files and 1 unchanged file read for context · 133 lines of code (the changes with a few lines around them)",
    );
    expect(exportCodeText(bundle, "md")).toBe(
      "The code each step explains, from up to 11 changed files, and excerpts of 1 unchanged file",
    );
    expect(exportAlsoText(fixture)).toBe("Author names");
    const local = ChangeStory.parse({
      ...fixture,
      source: { kind: "local-commit", repoPath: "/w/bolt", rev: "HEAD" },
      meta: { ...fixture.meta, authors: [{ name: "Ann", email: "ann@example.com" }] },
      provenance: {
        ...fixture.provenance,
        stages: [stage("narrative", "opus", { costUsd: 0.1 })],
      },
    });
    expect(exportAlsoText(local)).toBe(
      "The repository's path on this computer, author names and emails, cost estimates",
    );
  });
});

describe("fonts inside an offline page", () => {
  const css = [
    '@font-face{font-family:Inter Variable;font-style:italic;src:url(/assets/n-i.woff2)format("woff2")}',
    '@font-face{font-family:"Inter Variable";font-style:normal;src:url(/assets/n.woff2)format("woff2-variations"),url(/assets/n.woff)format("woff");unicode-range:U+??,U+131}',
    "@font-face{font-family:Inter Variable;src:url(/assets/n-vi.woff2);unicode-range:U+102-103,U+1EA0-1EF9}",
    "@font-face{font-family:IBM Plex Serif;src:url(/assets/p.woff)format('woff')}",
    "body{font-family:x}",
  ].join("\n");

  it("reads @font-face rules: family, WOFF2 file, style and Latin coverage", () => {
    const faces = fontFacesIn(css);
    expect(faces.map((f) => [f.family, f.woff2, f.italic, f.latin])).toEqual([
      ["Inter Variable", "/assets/n-i.woff2", true, true],
      ["Inter Variable", "/assets/n.woff2", false, true],
      ["Inter Variable", "/assets/n-vi.woff2", false, false],
      ["IBM Plex Serif", null, false, true],
    ]);
    expect(fontFaceInfo("body{color:red}")).toBeNull();
    expect(coversLatin("")).toBe(true);
    expect(coversLatin("U+0000-00FF")).toBe(true);
    expect(coversLatin("U+0100-024F")).toBe(false);
  });

  it("picks the Latin WOFF2 faces of a theme's families, upright first", () => {
    const picked = pickFontFaces(fontFacesIn(css), Object.values(HOUSE_FONTS));
    expect(picked.map((f) => f.woff2)).toEqual(["/assets/n.woff2", "/assets/n-i.woff2"]);
    expect(pickFontFaces(fontFacesIn(css), ["IBM Plex Serif"])).toEqual([]);
  });

  it("inlines the WOFF2 file and drops every other source", () => {
    const rule = fontFacesIn(css)[1]!.cssText;
    expect(inlineFontRule(rule, "data:font/woff2;base64,AAAA")).toBe(
      '@font-face{font-family:"Inter Variable";font-style:normal;src: url(data:font/woff2;base64,AAAA) format("woff2-variations");unicode-range:U+??,U+131}',
    );
  });
});

describe("export file names", () => {
  const pr = (title: string, over: ExportNamed["meta"] = {}): ExportNamed => ({
    source: { kind: "github-pr", host: "github.com", owner: "acme", repo: "shop", number: 482 },
    meta: { title, ...over },
  });
  const local = (title: string, over: ExportNamed["meta"] = {}): ExportNamed => ({
    source: { kind: "local-commit", repoPath: "/Users/me/Workspace/bolt", rev: "HEAD" },
    meta: { title, headSha: "39fb74b".padEnd(40, "b"), ...over },
  });

  it("names a file as it always did, unless another name is chosen", () => {
    expect(DEFAULT_EXPORT_NAME).toBe("{repo}-{change}-story");
    expect(exportFileName(pr("Add retries"), "html")).toBe("shop-pr482-story.html");
    expect(exportFileName(pr("Add retries"), "md", DEFAULT_EXPORT_NAME)).toBe(
      "shop-pr482-story.md",
    );
    expect(exportFileName(local("x"), "json")).toBe("bolt-39fb74b-story.json");
  });

  it("makes every name the Settings page offers", () => {
    const sample = (template: string) => exportFileName(EXPORT_NAME_SAMPLE, "html", template);
    expect(EXPORT_NAME_PRESETS.map((p) => sample(p.template))).toEqual([
      "shop-pr482-story.html",
      "shop-pr482.html",
      "shop-add-checkout-retries.html",
      "shop-pr482-add-checkout-retries.html",
      "add-checkout-retries.html",
      "2026-10-04-shop-add-checkout-retries.html",
    ]);
    // every preset is a template that passes its own check, and the default comes first
    expect(EXPORT_NAME_PRESETS.map((p) => checkExportName(p.template))).toEqual(
      EXPORT_NAME_PRESETS.map(() => null),
    );
    expect(EXPORT_NAME_PRESETS[0]?.template).toBe(DEFAULT_EXPORT_NAME);
    expect(new Set(EXPORT_NAME_PRESETS.map((p) => p.template)).size).toBe(
      EXPORT_NAME_PRESETS.length,
    );
  });

  it("names a local repository by its folder and a change by its title", () => {
    // "folder or repo, then the title of the change"
    expect(exportFileName(local("Fix the retry loop"), "html", "{repo}-{title}")).toBe(
      "bolt-fix-the-retry-loop.html",
    );
    expect(exportFileName(pr("Fix the retry loop"), "html", "{repo}-{title}")).toBe(
      "shop-fix-the-retry-loop.html",
    );
  });

  it("writes a title as a short, safe word list", () => {
    const title = (t: string) => exportNameParts(pr(t)).title;
    expect(title("Résumé: add (v2) retries!")).toBe("resume-add-v2-retries");
    expect(title("Fix `charge()` — it doubled   payments")).toBe("fix-charge-it-doubled-payments");
    // long titles end at a whole word
    const long = title(
      "Make the checkout retry with exponential backoff when the payment provider times out",
    );
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toBe("make-the-checkout-retry-with-exponential-backoff-when-the");
    expect(title("x".repeat(90))).toBe("x".repeat(60));
    // nothing a file name can hold
    expect(title("日本語")).toBe("");
  });

  it("leaves out a part with nothing to say, with its separator", () => {
    expect(exportFileName(pr(""), "html", "{repo}-{title}")).toBe("shop.html");
    expect(exportFileName(pr(""), "html", "{date}-{repo}-{change}")).toBe("shop-pr482.html");
    expect(exportFileName(pr(""), "html", "{repo}-{title}-{change}")).toBe("shop-pr482.html");
    // nothing at all: the default name
    expect(exportFileName(pr(""), "html", "{title}")).toBe("shop-pr482-story.html");
    expect(exportFileName({ source: pr("").source }, "html", "{title}")).toBe(
      "shop-pr482-story.html",
    );
  });

  it("dates a name with the day the change was made", () => {
    const date = (meta: ExportNamed["meta"]) => exportNameParts(pr("t", meta)).date;
    expect(date({ mergedAt: "2026-10-04T09:30:00Z", createdAt: "2026-09-30T08:00:00Z" })).toBe(
      "2026-10-04",
    );
    expect(date({ createdAt: "2026-09-30T08:00:00Z" })).toBe("2026-09-30");
    expect(date({ commits: [{ date: "2026-08-01T10:00:00+02:00" }, { date: "2026-08-03" }] })).toBe(
      "2026-08-03",
    );
    expect(date({})).toBe("");
    expect(date({ mergedAt: "yesterday" })).toBe("");
  });

  it("takes any pattern of the parts, with - _ . and spaces between them", () => {
    const named = (template: string) => exportFileName(EXPORT_NAME_SAMPLE, "md", template);
    expect(named("{repo}_{title}_{date}")).toBe("shop_add-checkout-retries_2026-10-04.md");
    expect(named("{repo} - {title}")).toBe("shop - add-checkout-retries.md");
    expect(named("story of {repo}.{change}")).toBe("story of shop.pr482.md");
    expect(named("  {title}  ")).toBe("add-checkout-retries.md");
  });

  it("keeps names to a sane length and off the names Windows keeps", () => {
    const wordy = "{title}-".repeat(8);
    const name = exportFileName(pr("one two three four five six seven eight"), "html", wordy);
    expect(name.length).toBeLessThanOrEqual(100 + ".html".length);
    expect(name.endsWith("-.html")).toBe(false);
    const device = {
      source: { kind: "local-commit", repoPath: "/w/con", rev: "abcdef1" },
    } as const;
    expect(exportFileName(device, "html", "{repo}")).toBe("con-story.html");
    expect(exportFileName(device, "html", "{repo}-{change}")).toBe("con-abcdef1.html");
  });

  it("uses the default for a pattern that can't be used", () => {
    for (const bad of ["", "   ", "plain", "{nope}", "../{repo}", "{repo}/{title}", "{repo}.html"])
      expect(exportFileName(pr("t"), "html", bad)).toBe("shop-pr482-story.html");
  });

  it("says what is wrong with a pattern, and nothing about a good one", () => {
    expect(checkExportName("{repo}-{title}")).toBeNull();
    expect(checkExportName("{date} {repo}_{change}.v2")).toBeNull();
    expect(checkExportName("")).toMatch(/Write a name/);
    expect(checkExportName("{owner}-{repo}")).toMatch(/“\{owner\}” is not a part.*\{repo\}/);
    expect(checkExportName("story")).toMatch(/Use at least one part/);
    expect(checkExportName("{repo}/{title}")).toMatch(/not “\/”/);
    expect(checkExportName("{repo}:{title}")).toMatch(/not “:”/);
    expect(checkExportName("{repo")).toMatch(/not “\{”/);
    expect(checkExportName("{repo}.HTML")).toMatch(/Leave out the extension/);
    expect(checkExportName("{repo}-".repeat(20))).toMatch(/too long/);
  });
});

describe("pages in watched folders", () => {
  const envelope = {
    kind: "himyc-export",
    formatVersion: EXPORT_FORMAT_VERSION,
    exportedAt: "2026-10-06T09:00:00Z",
    exportedBy: "reader",
    story: fixture,
    bundle: DiffBundle.parse(raw.bundle),
    answers: [],
  };

  it("makes a full library card of a page this version reads", () => {
    const card = exportPageCard(envelope)!;
    expect(card.exportedAt).toBe("2026-10-06T09:00:00Z");
    expect(card.story).toMatchObject({
      id: fixture.id,
      title: fixture.headline,
      status: fixture.status,
      repo: { name: "acme/shop" },
    });
    expect(card.story.files).toBeGreaterThan(0);
    expect(card.story.steps).toBeGreaterThan(0);
  });

  it("still lists a page from another version: headline, repository, change and dates", () => {
    const later = {
      ...envelope,
      formatVersion: EXPORT_FORMAT_VERSION + 1,
      story: { ...fixture, schemaVersion: 99, steps: "a shape this version does not know" },
    };
    const card = exportPageCard(later)!;
    expect(card.story).toEqual({
      id: fixture.id,
      title: fixture.headline,
      source: "acme/shop#482",
      generatedAt: fixture.provenance.generatedAt,
      status: fixture.status,
      repo: { name: "acme/shop", full: "github.com/acme/shop", kind: "github" },
      sourceKind: "pr",
      sourceLabel: "PR #482",
    });
    // even less: the headline is enough
    expect(
      exportPageCard({ kind: "himyc-export", story: { id: "x", headline: "Retry safely" } }),
    ).toEqual({
      story: { id: "x", title: "Retry safely", source: "", generatedAt: "", status: "complete" },
    });
  });

  it("is null for anything that isn't a page from himyc", () => {
    expect(exportPageCard(null)).toBeNull();
    expect(exportPageCard({ kind: "something-else", story: fixture })).toBeNull();
    expect(exportPageCard({ kind: "himyc-export", story: { id: "x" } })).toBeNull();
  });
});
