import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type Answer,
  ChangeStory,
  changeRevs,
  DiffBundle,
  EXPORT_TEMPLATE_SLOTS,
  ExportEnvelope,
  exportedCode,
  exportFileName,
  fillExportTemplate,
  readExportData,
  type SourceRef,
} from "@himyc/schema";
import { describe, expect, it } from "vitest";
import {
  buildEnvelope,
  houseFontCss,
  markdownInfo,
  PR_DESCRIPTION_LIMIT,
  privacySummary,
  renderExportHtml,
  storyJson,
  storyModels,
  storyToMarkdown,
} from "../src";
import { bigStory } from "./big-story";

function fixture(name: string) {
  const raw = JSON.parse(
    readFileSync(join(import.meta.dirname, "../../fixtures/data", `${name}.json`), "utf8"),
  ) as { story: unknown; bundle: unknown };
  return { story: ChangeStory.parse(raw.story), bundle: DiffBundle.parse(raw.bundle) };
}

/** The reader template's shape (apps/web vite.export.config.ts), minus the app. */
const TEMPLATE = `<!doctype html>
${EXPORT_TEMPLATE_SLOTS.html}
<head><meta charset="utf-8"><title>How I Met Your Change</title>
${EXPORT_TEMPLATE_SLOTS.fonts}
</head>
<body><div id="root"></div>
${EXPORT_TEMPLATE_SLOTS.data}
<script type="module">document.title = "<\\/script> stays as built";</script>
</body></html>
`;

const answer = (over: Partial<Answer> = {}): Answer => ({
  id: "a1",
  storyId: "fixture-retry-idempotency",
  threadId: "step:c-C3",
  stepId: "c-C3",
  note: { n: 1, text: "our side" },
  question: "Why check the table first?",
  answer: "Because a lost **response** doesn't mean a lost payment.",
  model: "claude-opus-5-5",
  effort: "high",
  createdAt: "2026-10-04T10:00:00Z",
  filesRead: [],
  status: "done",
  ...over,
});

describe("Markdown export", () => {
  const { story, bundle } = fixture("retry-idempotency");
  const md = storyToMarkdown(story, bundle);

  it("tells the story in the reader's order: problem, solution, steps, big picture", () => {
    expect(md.startsWith("# Payment retries now carry an idempotency key")).toBe(true);
    const headings = md.split("\n").filter((l) => l.startsWith("## "));
    expect(headings).toEqual([
      "## 01 · The problem",
      "## 02 · The solution",
      "## 03 · One key per payment attempt",
      "## 04 · Remembering keys in the database",
      "## 05 · Charging at most once",
      "## 06 · A timeout, then a harmless retry",
      "## 07 · The big picture",
      "## Other changes",
    ]);
    expect(md).toContain("**acme/shop#482** · pull request");
  });

  it("puts each step's notes under the code they explain, as fenced diffs", () => {
    const step = md.slice(md.indexOf("## 05 ·"), md.indexOf("## 06 ·"));
    // the code folds away under a summary, so the prose reads on
    expect(step).toContain("<details>\n<summary>The code: 1 change in 1 file</summary>\n\n");
    expect(step.indexOf("</details>")).toBeGreaterThan(step.indexOf("2. **line"));
    expect(step).toContain("`src/payments/service.ts` · lines 1–28");
    expect(step).toContain('```diff\n import { db } from "../db/client";');
    expect(step).toContain('+import { idempotencyKey } from "./keys";');
    expect(step).toContain("-  const result = await stripe.charges.create({");
    expect(step).toMatch(/1\. \*\*line \d+\*\* — our side: already recorded\?/);
    expect(step).toMatch(/2\. \*\*line \d+\*\* — Stripe's side: same key, same charge/);
    expect(step.indexOf("```diff")).toBeLessThan(step.indexOf("1. **line"));
  });

  it("turns references, concepts and claims into readable Markdown", () => {
    expect(md).toContain("`keys.ts:7–9`"); // {{ref:…}} → file:lines
    expect(md).toContain("*One key per payment attempt* (step 03)"); // {{concept:…}}
    expect(md).toMatch(
      /\[\^P2\]: 14 double charges were reported in one week\. \*Observed\* — issue #212/,
    );
    expect(md).not.toMatch(/\{\{(ref|concept|claim):/);
  });

  it("draws diagrams as Mermaid and lists other changes with their reasons", () => {
    // each application is a subgraph around its nodes
    expect(md).toContain(
      '```mermaid\nflowchart TD\n  subgraph g0["shop"]\n    n0["Payment worker"]\n    n1["charge()"]\n  end\n  subgraph g1["Postgres"]\n    n3["payments table"]\n  end\n  n2["Stripe"]\n',
    );
    expect(md).toContain('n1 -->|"new charge ✕"| n2');
    // a sequence: numbered, an application a box around its participants;
    // a call, an event, a message to itself, a reply with data
    expect(md).toContain(
      "```mermaid\nsequenceDiagram\n  autonumber\n  actor n0 as Customer\n  box transparent shop\n    participant n1 as Checkout\n    participant n2 as Payment worker\n  end\n  participant n3 as Stripe\n  n0->>n1: pays\n  n1-)n2: payment job\n  n2->>n3: charge\n  n2->>n2: no answer in time ✕\n  n2->>n3: retry = new charge ✕\n  n3-->>n2: a second charge\n```",
    );
    expect(md).toContain("| Change | Why it isn't in the story | Files | Lines |");
    expect(md).toContain("| 1 dependency bump | Bumps the Stripe SDK from 14.2 to 14.5");
    expect(md).toContain("`pnpm-lock.yaml` | +2 −2 |");
  });

  it("answers the seven questions up front, in short", () => {
    expect(md.indexOf("**In short**")).toBeGreaterThan(md.indexOf("**acme/shop#482**"));
    expect(md.indexOf("**In short**")).toBeLessThan(md.indexOf("## 01 ·"));
    expect(md).toContain("1. **What problem was solved?** When checkout timed out");
    expect(md).toContain("5. **What are the important pieces?**");
    expect(md).toContain("   - idempotencyKey(): one stable key per payment attempt (step 03)");
    // an answer left empty gets no line (no dangling "5. **…?**")
    const synthesis = story.synthesis!;
    const bare = ChangeStory.parse({
      ...story,
      synthesis: { ...synthesis, answers: { ...synthesis.answers, keyPieces: [] } },
    });
    const out = storyToMarkdown(bare, bundle);
    expect(out).not.toContain("What are the important pieces?");
    expect(out).toContain("5. **How do they connect?**");
  });

  it("names the models that wrote the story, with their versions", () => {
    expect(md).toContain("written by hand");
    const generated = ChangeStory.parse({
      ...story,
      provenance: {
        ...story.provenance,
        stages: [
          {
            name: "triage",
            runner: "claude-code-cli",
            model: "haiku",
            servedModel: "claude-haiku-4-5-20251001",
            durationMs: 1,
            cached: false,
          },
          {
            name: "write",
            runner: "claude-code-cli",
            model: "opus",
            servedModel: "claude-opus-5-5",
            durationMs: 1,
            cached: false,
          },
          {
            name: "order",
            runner: "claude-code-cli",
            model: "claude-opus-5-5",
            durationMs: 1,
            cached: true,
          },
        ],
      },
    });
    // the writing models first, then the ones that sorted the changes, as the reader says it
    expect(storyModels(generated)).toEqual(["Opus 5.5", "Haiku 4.5"]);
    const out = storyToMarkdown(generated, bundle);
    expect(out).toContain("written by Opus 5.5, changes sorted by Haiku 4.5, through Claude Code");
    expect(out).not.toContain("your Claude Code");
  });

  it("appends saved questions, and shortens long snippets", () => {
    const withQa = storyToMarkdown(story, bundle, {
      answers: [
        answer({ model: "opus", servedModel: "claude-opus-5-5" }),
        answer({ id: "a2", status: "error", question: "Broken?" }),
        answer({
          id: "a3",
          question: "Is <T> generic?",
          answer: "# Short answer\n\nYes.\n\n```md\n# kept in code\n```\n\n## More",
          model: "sonnet",
          servedModel: "claude-sonnet-5-5",
        }),
      ],
    });
    expect(withQa).toContain("## Questions asked about this story");
    expect(withQa).toContain("**Why check the table first?**");
    // the model that answered, with its version
    expect(withQa).toContain(
      "About *Charging at most once*, note 1 · answered by Opus 5.5 (high effort)",
    );
    expect(withQa).toContain("answered by Sonnet 5.5");
    expect(withQa).not.toContain("Broken?");
    // questions can't open HTML tags; an answer's headings sit under its question
    expect(withQa).toContain("**Is &lt;T> generic?**");
    expect(withQa).toContain("#### Short answer\n\nYes.");
    expect(withQa).toContain("```md\n# kept in code\n```");
    expect(withQa).toContain("\n##### More");

    const short = storyToMarkdown(story, bundle, { maxSnippetLines: 6 });
    expect(short).toMatch(/@@ … \d+ lines? not shown … @@/);
  });

  it("keeps code fences intact when the code has backticks", () => {
    const step = md.slice(md.indexOf("## 03 ·"), md.indexOf("## 04 ·"));
    // the key template literal has backticks: the fence stays three, the code intact
    // biome-ignore lint/suspicious/noTemplateCurlyInString: the code under test
    expect(step).toContain("+  return `order:${order.id}:attempt:${order.paymentAttempt}`;");
    // code with a fence of its own gets a longer one
    const hunk = bundle.inventory.hunks.find((h) => h.fileId === "F7")!;
    const fenced = DiffBundle.parse({
      ...bundle,
      inventory: {
        ...bundle.inventory,
        hunks: bundle.inventory.hunks.map((h) =>
          h === hunk
            ? { ...h, lines: h.lines.map((l, i) => (i === 1 ? { ...l, text: "```js" } : l)) }
            : h,
        ),
      },
    });
    const out = storyToMarkdown(story, fenced);
    expect(out).toContain("````diff");
    expect(out).toContain("+```js");
  });

  it("leaves inline code as written around claims", () => {
    const told = ChangeStory.parse({
      ...story,
      solution: {
        ...story.solution!,
        whyItWorks: "Use `a ? b : c ;` and `x  y` twice {{claim:P1}}. Then {{claim:P9}} more.",
      },
    });
    const out = storyToMarkdown(told, bundle);
    expect(out).toContain("**Why it works.** Use `a ? b : c ;` and `x  y` twice[^P1]. Then more.");
  });

  it("lists a step's other changes when only the notes' code fits", () => {
    const full = storyToMarkdown(story, bundle, { maxLength: Number.POSITIVE_INFINITY });
    expect(full).not.toContain("not shown here");
    const tight = storyToMarkdown(story, bundle, { maxSnippetsPerStep: 0 });
    expect(tight.length).toBeLessThan(full.length);
    // step 04 has no notes: its changes are listed, not shown
    const step4 = tight.slice(tight.indexOf("## 04 ·"), tight.indexOf("## 05 ·"));
    expect(step4).not.toContain("```diff");
    expect(step4).toContain(
      "*Also in this step, not shown here: 2 more changes in 2 files — `db/migrations/0007_payment_idempotency_key.sql` +3 −0, `src/db/client.ts` +3 −0.*",
    );
    // step 05's notes still sit under the code they explain
    const step5 = tight.slice(tight.indexOf("## 05 ·"), tight.indexOf("## 06 ·"));
    expect(step5).toContain("`src/payments/service.ts`");
    expect(step5).toMatch(/1\. \*\*line \d+\*\* — our side: already recorded\?/);
    expect(tight).toContain(
      "Some steps list changes instead of showing them, so this fits a pull request description; the offline page (.html) has the whole story.",
    );
    // the default budget is GitHub's limit, which the reference story fits whole
    expect(markdownInfo(story, bundle)).toEqual({
      markdown: full,
      length: full.length,
      limit: PR_DESCRIPTION_LIMIT,
      fits: true,
      level: "whole",
    });
    expect(full).not.toContain("pull request description");
    expect(PR_DESCRIPTION_LIMIT).toBe(65_536);
  });

  it("tells a step with less and less code until it fits", () => {
    const step = (md: string) => md.slice(md.indexOf("## 03 ·"), md.indexOf("## 04 ·"));
    const { story: big, bundle: code } = bigStory(40);
    const at = (maxLength: number) => markdownInfo(big, code, { maxLength });
    const whole = at(Number.POSITIVE_INFINITY);
    expect(whole.level).toBe("whole");
    const shorter = at(whole.length - 1);
    expect(shorter.level).toBe("snippets");
    expect(shorter.markdown).toContain("Long snippets are shortened, so this fits");

    // only the noted lines, ±2
    const lines = at(Math.round(whole.length * 0.75));
    expect(lines.level).toBe("noted-lines");
    // the note is on the hunk's 6th line: lines 4–8 show
    expect(step(lines.markdown)).toContain(
      "```diff\n@@ … 3 lines not shown … @@\n                 .putMetadata(",
    );
    expect(lines.markdown).toContain(
      "Steps show only the lines their notes point at, so this fits",
    );

    // the notes as `path:line` — note, without code
    const list = at(Math.round(whole.length * 0.4));
    expect(list.level).toBe("note-list");
    expect(step(list.markdown)).not.toContain("```");
    expect(step(list.markdown)).toContain(
      "- `services/restaurant-service/src/main/kotlin/com/bovi/restaurant/service/order/PaymentIntentService1.kt:24` — In `PaymentIntentService1.kt`, a lunch paid at the counter",
    );
    expect(step(list.markdown)).toContain("*The code isn't shown here: 40 changes in 10 files — ");

    // the first notes, then how many more
    const capped = at(Math.round(whole.length * 0.2));
    expect(capped.level).toBe("capped-notes");
    expect(step(capped.markdown)).toMatch(
      /\*…and \d+ more notes — the offline page \(\.html\) has them all\.\*/,
    );
    for (const info of [shorter, lines, list, capped]) {
      expect(info.fits).toBe(true);
      expect(info.length).toBeLessThanOrEqual(info.limit);
      expect(info.length).toBe(info.markdown.length);
      expect(info.markdown).toContain("so this fits a pull request description");
    }
  });

  it("fits a 150-block change with a note on every block, and a 266-block one", () => {
    for (const [blocks, steps] of [
      [150, 1],
      [266, 3],
    ] as const) {
      const { story: big, bundle: code } = bigStory(blocks, { steps });
      const full = markdownInfo(big, code, { maxLength: Number.POSITIVE_INFINITY });
      expect(full.length).toBeGreaterThan(3 * PR_DESCRIPTION_LIMIT);
      // the whole story is too long for GitHub, and its colophon says so
      expect(full.markdown).toContain(
        `This Markdown is ${full.length.toLocaleString("en")} characters, longer than a GitHub pull request description allows (65,536)`,
      );
      const info = markdownInfo(big, code);
      expect(info.length).toBeLessThanOrEqual(PR_DESCRIPTION_LIMIT);
      expect(info.fits).toBe(true);
      expect(info.markdown).toContain("so this fits a pull request description");
      expect(info.markdown).not.toContain("longer than");
      // every step still says what it changed
      expect(info.markdown.match(/<summary>The code: /g)).toHaveLength(steps);
    }
  });

  it("says how long it is when even the shortest telling is too long", () => {
    const { story: big, bundle: code } = bigStory(20);
    const huge = answer({ storyId: big.id, answer: "A very long answer. ".repeat(4_000) });
    const info = markdownInfo(big, code, { answers: [huge] });
    expect(info.fits).toBe(false);
    expect(info.level).toBe("capped-notes");
    expect(info.length).toBeGreaterThan(PR_DESCRIPTION_LIMIT);
    expect(info.markdown).toContain(
      `but this Markdown is still ${info.length.toLocaleString("en")} characters, longer than a GitHub pull request description allows (65,536); the offline page (.html) has the whole story.`,
    );
    expect(info.markdown).not.toContain("so this fits");
  });

  it("names a local commit by the sha its revision resolved to", () => {
    const head = ChangeStory.parse({
      ...story,
      source: { kind: "local-commit", repoPath: "/Users/me/Workspace/Bovi/bovi", rev: "HEAD" },
      meta: { ...story.meta, headSha: "5975565".padEnd(40, "c") },
    });
    expect(storyToMarkdown(head, bundle)).toContain("**bovi@5975565** · commit");
  });

  it("renders a partial story with what it has", () => {
    const partial = fixture("retry-idempotency-partial");
    const out = storyToMarkdown(partial.story, partial.bundle);
    expect(out).toContain("Parts of this story could not be written.");
  });
});

describe("offline page and story data", () => {
  const { story, bundle } = fixture("retry-idempotency");

  it("leaves this computer out of the offline page: no repository path, no costs", () => {
    const local = ChangeStory.parse({
      ...story,
      source: { kind: "local-commit", repoPath: "/Users/me/Workspace/Bovi/bovi", rev: "HEAD" },
      meta: { ...story.meta, authors: [{ name: "Ann", email: "ann@example.com" }] },
      provenance: {
        ...story.provenance,
        stages: [
          {
            name: "narrative",
            runner: "claude-code-cli",
            model: "opus",
            servedModel: "claude-opus-5-5",
            durationMs: 1,
            inputTokens: 1200,
            outputTokens: 300,
            costUsd: 0.42,
            costKind: "subscription-estimate",
            cached: false,
          },
        ],
      },
    });
    const env = buildEnvelope({ story: local, bundle, exportedBy: "engine" });
    expect(ExportEnvelope.parse(env).story.source).toEqual({
      kind: "local-commit",
      repoPath: "bovi",
      rev: "HEAD",
    });
    const json = JSON.stringify(env);
    expect(json).not.toContain("/Users/me");
    expect(json).not.toMatch(/costUsd|costKind|inputTokens|outputTokens/);
    // the page names the authors, without their emails
    expect(env.story.meta.authors).toEqual([{ name: "Ann" }]);
    expect(json).not.toContain("ann@example.com");
    expect(env.story.provenance.stages[0]).toMatchObject({ model: "opus", durationMs: 1 });
    // the story itself is untouched
    expect(local.provenance.stages[0]!.costUsd).toBe(0.42);
  });

  it("embeds the house fonts from the built reader", () => {
    const web = mkdtempSync(join(tmpdir(), "himyc-fonts-"));
    mkdirSync(join(web, "assets"));
    writeFileSync(
      join(web, "assets", "index-x.css"),
      [
        '@font-face{font-family:Inter Variable;font-style:italic;src:url(/assets/news-italic.woff2)format("woff2")}',
        '@font-face{font-family:Inter Variable;font-style:normal;src:url(/assets/news-latin.woff2)format("woff2-variations");unicode-range:U+??,U+131}',
        '@font-face{font-family:Inter Variable;font-style:normal;src:url(/assets/news-viet.woff2)format("woff2");unicode-range:U+102-103}',
        '@font-face{font-family:Lora Variable;src:url(/assets/lora.woff2)format("woff2")}',
        ".x{color:red}",
      ].join(""),
    );
    for (const f of ["news-latin", "news-viet", "news-italic", "lora"])
      writeFileSync(join(web, "assets", `${f}.woff2`), f);
    const css = houseFontCss(web);
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css).toContain(
      `src: url(data:font/woff2;base64,${Buffer.from("news-latin").toString("base64")}) format("woff2-variations")`,
    );
    // upright first: it carries most of the text
    expect(css.indexOf("font-style:normal")).toBeLessThan(css.indexOf("font-style:italic"));
    expect(css).not.toContain("Lora");
    expect(css).not.toContain("/assets/");
    expect(houseFontCss(join(web, "nowhere"))).toBe("");
  });

  it("builds a valid envelope with only this story's finished answers", () => {
    const env = buildEnvelope({
      story,
      bundle,
      exportedBy: "cli",
      answers: [
        answer(),
        answer({ id: "x", storyId: "other" }),
        answer({ id: "y", status: "error" }),
      ],
      exportedAt: "2026-10-04T12:00:00Z",
    });
    expect(ExportEnvelope.parse(env).answers.map((a) => a.id)).toEqual(["a1"]);
    expect(env).toMatchObject({ kind: "himyc-export", formatVersion: 1, exportedBy: "cli" });
  });

  it("embeds the envelope as JSON that can't break out of its element", () => {
    const evil = ChangeStory.parse({
      ...story,
      meta: { ...story.meta, title: 'A </script><script>alert(1)</script> "title"' },
      headline: "Ends here </script>",
    });
    const env = buildEnvelope({ story: evil, bundle, exportedBy: "cli", theme: "dark" });
    const html = renderExportHtml(TEMPLATE, env, { fontCss: "@font-face{font-family:X}" });
    const data = readExportData(html)!;
    expect(data.encoding).toBe("json");
    expect(ExportEnvelope.parse(JSON.parse(data.data)).story.headline).toBe("Ends here </script>");
    // only the template's own script tag remains
    expect(html.match(/<script/g)).toHaveLength(2);
    expect(html).toContain(
      "<title>A &lt;/script&gt;&lt;script&gt;alert(1)&lt;/script&gt; &quot;title&quot; — How I Met Your Change</title>",
    );
    expect(html).toContain('<html lang="en" data-theme="dark">');
    expect(html).toContain('<style id="himyc-fonts">@font-face{font-family:X}</style>');
    // the app script is untouched (its CSP hash stays valid)
    expect(html).toContain(
      '<script type="module">document.title = "<\\/script> stays as built";</script>',
    );
  });

  it("gzips big stories", () => {
    const env = buildEnvelope({ story, bundle, exportedBy: "engine" });
    const html = renderExportHtml(TEMPLATE, env, { compressAbove: 0 });
    const data = readExportData(html)!;
    expect(data.encoding).toBe("gzip-base64");
    const json = gunzipSync(Buffer.from(data.data, "base64")).toString("utf8");
    expect(ExportEnvelope.parse(JSON.parse(json))).toEqual(env);
    expect(html.length).toBeLessThan(JSON.stringify(env).length);
  });

  it("refuses anything that isn't the reader template", () => {
    expect(() =>
      fillExportTemplate("<!doctype html><title>x</title>", {
        data: "{}",
        encoding: "json",
        title: "t",
      }),
    ).toThrow(/template/);
    expect(readExportData(TEMPLATE)).toBeNull();
  });

  it("writes {story, bundle} like --out does", () => {
    const parsed = JSON.parse(storyJson(story, bundle));
    expect(ChangeStory.parse(parsed.story)).toEqual(story);
    expect(storyJson(story, bundle)).toBe(JSON.stringify({ story, bundle }, null, 2));
  });

  it("summarizes the code an export carries", () => {
    expect(exportedCode(bundle)).toEqual({ files: 11, contextFiles: 1, lines: 133 });
    expect(privacySummary({ story, bundle, answers: [answer()] })).toEqual([
      "Includes 11 changed files and 1 unchanged file read for context: 133 lines of code, and 1 saved question.",
      "Anyone with this file can read this code.",
    ]);
  });

  it("names files after the repository and the change", () => {
    const names = (
      [
        { kind: "github-pr", host: "github.com", owner: "acme", repo: "shop", number: 482 },
        {
          kind: "github-commit",
          host: "github.com",
          owner: "acme",
          repo: "Shop",
          sha: "5975565aa".padEnd(40, "0"),
        },
        {
          kind: "github-compare",
          host: "github.com",
          owner: "acme",
          repo: "shop",
          base: "main",
          head: "feat/x",
        },
        { kind: "local-commit", repoPath: "/Users/me/Workspace/Bovi/bovi", rev: "5975565" },
        {
          kind: "local-range",
          repoPath: "C:\\code\\my app",
          base: "HEAD~3",
          head: "HEAD",
          mergeBase: true,
        },
      ] satisfies SourceRef[]
    ).map((source) => exportFileName({ source }, "html"));
    expect(names).toEqual([
      "shop-pr482-story.html",
      "shop-5975565-story.html",
      "shop-main-feat-x-story.html",
      "bovi-5975565-story.html",
      "my-app-head-3-head-story.html",
    ]);
  });

  it("names a moving revision (HEAD, HEAD~3, a branch) by the commit it resolved to", () => {
    const meta = { baseSha: "1111111".padEnd(40, "a"), headSha: "39fb74b".padEnd(40, "b") };
    const local = (rev: string) =>
      exportFileName({ source: { kind: "local-commit", repoPath: "/w/bovi", rev }, meta }, "md");
    expect(local("HEAD")).toBe("bovi-39fb74b-story.md");
    expect(local("main")).toBe("bovi-39fb74b-story.md");
    expect(local("39fb74b".padEnd(40, "b"))).toBe("bovi-39fb74b-story.md");
    const range = (base: string, head: string) =>
      exportFileName(
        { source: { kind: "local-range", repoPath: "/w/bovi", base, head, mergeBase: true }, meta },
        "html",
      );
    // branch names read better than shas in a range; relative names don't
    expect(range("main", "feature/lunch")).toBe("bovi-main-feature-lunch-story.html");
    expect(range("HEAD~3", "HEAD")).toBe("bovi-1111111-39fb74b-story.html");
    expect(changeRevs({ kind: "local-commit", repoPath: "/w/bovi", rev: "HEAD" }, meta)).toEqual({
      head: "39fb74b",
    });
  });
});
