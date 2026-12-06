import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle } from "@himyc/schema";
import { MantineProvider } from "@mantine/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import { EvidenceNote } from "../src/richtext/Evidence";
import { RichText } from "../src/richtext/RichText";
import { type StoryActions, StoryContext } from "../src/story/context";

// Epic 13: the RichText renderer builds an AST and React nodes, never HTML
// strings. Whatever a model (or a tampered story file) writes, the markup
// that reaches the page has only the renderer's own elements and attributes.

function loadRaw(name: string) {
  return JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  ) as { story: unknown; bundle: unknown };
}

function modelOf(raw: { story: unknown; bundle: unknown }) {
  return new StoryModel(ChangeStory.parse(raw.story), DiffBundle.parse(raw.bundle));
}

const noop = () => {};
function actions(model: StoryModel): StoryActions {
  return {
    model,
    previewRef: noop,
    focusRef: noop,
    openInDiff: noop,
    goToConcept: noop,
    previewedRef: null,
  };
}

function render(model: StoryModel, node: ReactNode): string {
  return renderToStaticMarkup(
    createElement(
      MantineProvider,
      // no <style> of its own: only the renderer's markup is checked
      { withCssVariables: false, withGlobalClasses: false },
      createElement(StoryContext.Provider, { value: actions(model) }, node),
    ),
  );
}

const renderText = (model: StoryModel, text: string, as: "div" | "span" = "div") =>
  render(model, createElement(RichText, { text, as }));

/** The elements the renderer (and the icons in its evidence markers) may produce. */
const TAGS = new Set([
  "div",
  "span",
  "p",
  "ul",
  "li",
  "code",
  "em",
  "strong",
  "wbr",
  "button",
  "a",
  "aside",
  "blockquote",
  "svg",
  "path",
]);
const ATTRS =
  /^(class|href|type|title|style|role|tabindex|data-[\w-]+|aria-[\w-]+|xmlns|width|height|viewBox|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|d)$/i;

/** Every tag and attribute in some markup (React escapes text, so `<` only opens tags). */
function scan(html: string) {
  const tags: { name: string; attrs: [string, string][] }[] = [];
  for (const m of html.matchAll(/<\/?([A-Za-z][\w-]*)([^>]*)>/g)) {
    if (m[0].startsWith("</")) continue;
    const attrs: [string, string][] = [];
    for (const a of m[2]!.matchAll(/([^\s=/"]+)(?:="([^"]*)")?/g)) attrs.push([a[1]!, a[2] ?? ""]);
    tags.push({ name: m[1]!.toLowerCase(), attrs });
  }
  return tags;
}

function expectSafe(html: string, label: string) {
  expect(html.toLowerCase(), label).not.toContain("<script");
  expect(html.toLowerCase(), label).not.toContain("<img");
  expect(html.toLowerCase(), label).not.toContain("<iframe");
  for (const { name, attrs } of scan(html)) {
    expect(TAGS.has(name), `${label}: <${name}>`).toBe(true);
    for (const [k, v] of attrs) {
      expect(ATTRS.test(k), `${label}: <${name} ${k}>`).toBe(true);
      expect(/^on/i.test(k), `${label}: <${name} ${k}>`).toBe(false);
      if (k === "href") expect(v, `${label}: href`).toMatch(/^#[\w-]+$/);
      if (k === "style") expect(v, `${label}: style`).not.toMatch(/url\(|expression/i);
    }
  }
}

/** A small deterministic PRNG, so a failure is a repro. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const HOSTILE = [
  "<script>alert(1)</script>",
  "</p><script src=//evil.example/x.js></script>",
  '<img src=x onerror="alert(1)">',
  "<svg onload=alert(1)>",
  "<iframe src=javascript:alert(1)>",
  '<a href="javascript:alert(1)">click</a>',
  "[click](javascript:alert(1))",
  "[data](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
  "javascript:alert(document.cookie)",
  "JaVaScRiPt:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  '" onmouseover="alert(1)',
  "' onfocus='alert(1)' autofocus='",
  "&lt;script&gt;",
  "&#106;avascript:alert(1)",
  "<!-- comment -->",
  "<![CDATA[x]]>",
  "<style>body{background:url(javascript:alert(1))}</style>",
  "{{ref:R3}}",
  "{{ref:R999}}",
  "{{concept:C1}}",
  "{{concept:C99}}",
  "{{claim:P1}}",
  "{{claim:Z0}}",
  "{{ref:javascript:alert(1)}}",
  '{{concept:C1" onclick="alert(1)}}',
  "{{concept:<script>}}",
  "{{",
  "}}",
  "**",
  "*",
  "_",
  "`",
  "``",
  "\n\n",
  "\n- ",
  "- ",
  "* ",
  "\r\n\r\n",
  "\u0000",
  "‮",
  "\ud800",
  "😀",
  " ",
  "word",
  ".",
  ",",
  ")",
];

describe("RichText with hostile input (Epic 13)", () => {
  const model = modelOf(loadRaw("retry-idempotency"));

  it("(the check itself rejects unsafe markup)", () => {
    for (const bad of [
      "<p><script>x</script></p>",
      '<a href="javascript:alert(1)">x</a>',
      '<a href="data:text/html,x">x</a>',
      '<span onclick="x">x</span>',
      "<p><img src=x></p>",
      '<object data="x"></object>',
    ])
      expect(() => expectSafe(bad, bad)).toThrow();
    expect(() => expectSafe('<p class="a"><a href="#c-C1">x</a></p>', "ok")).not.toThrow();
  });

  it("renders tags in the text as text, never as elements", () => {
    const html = renderText(
      model,
      'Before <script>alert(1)</script> and <img src=x onerror="alert(1)"> and `<b onclick=x>` after',
    );
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(html).toContain("<code");
    expect(html).toContain("&lt;b onclick=x&gt;");
    expectSafe(html, "tags");
  });

  it("makes no links of its own: Markdown links and bare URLs stay text", () => {
    const html = renderText(
      model,
      "[click](javascript:alert(1)) and <https://example.com> and data:text/html,x",
    );
    expect(scan(html).some((t) => t.name === "a")).toBe(false);
    expect(html).toContain("[click](javascript:alert(1))");
    expectSafe(html, "links");
  });

  it("links only to known concepts, by their step's fragment", () => {
    const html = renderText(model, "See {{concept:C1}}, {{concept:C99}} and {{concept:C1.x}}.");
    const links = scan(html).filter((t) => t.name === "a");
    expect(links).toHaveLength(1);
    expect(Object.fromEntries(links[0]!.attrs).href).toBe("#c-C1");
    expectSafe(html, "concepts");
  });

  it("drops tokens that name nothing, and leaves malformed tokens as text", () => {
    const html = renderText(
      model,
      "A {{ref:R999}} B {{claim:Z0}} C {{ref:javascript:alert(1)}} D {{concept:<script>}}",
    );
    expect(scan(html).filter((t) => t.name === "button")).toHaveLength(0);
    expect(html).toContain("{{ref:javascript:alert(1)}}");
    expect(html).toContain("{{concept:&lt;script&gt;}}");
    expectSafe(html, "tokens");
  });

  it("keeps hostile story data (titles, paths, evidence) as text", () => {
    const raw = loadRaw("retry-idempotency") as {
      story: {
        concepts: { title: string }[];
        problem: {
          claims: {
            text: string;
            evidence: { sources: Record<string, string>[]; reasoning?: string };
          }[];
        };
      };
      bundle: { inventory: { files: { path: string }[] } };
    };
    const evil = '<script>alert(1)</script>" onclick="alert(1)';
    raw.story.concepts[0]!.title = evil;
    for (const f of raw.bundle.inventory.files) f.path = `javascript:alert(1)/${evil}/${f.path}`;
    const claim = raw.story.problem.claims[0]!;
    claim.text = evil;
    claim.evidence.reasoning = evil;
    claim.evidence.sources = [
      { kind: "pr-description", ref: "pr", quote: evil },
      { kind: "issue", ref: evil, quote: evil },
      { kind: "code", codeRef: "R3" },
    ];
    const hostile = modelOf(raw);
    const text = "{{ref:R3}} {{concept:C1}} {{claim:P1}}";
    const div = renderText(hostile, text);
    const span = renderText(hostile, text, "span");
    const note = render(hostile, createElement(EvidenceNote, { claimId: "P1", onClose: noop }));
    // the reference, the concept link and the evidence marker are all there
    for (const html of [div, span]) {
      expect(scan(html).filter((t) => t.name === "button")).toHaveLength(2);
      expect(scan(html).filter((t) => t.name === "a")).toHaveLength(1);
    }
    expect(note).toContain("<blockquote");
    expect(note).toContain("From issue &lt;script&gt;");
    for (const html of [div, span, note]) {
      expectSafe(html, "story data");
      expect(html).toContain("&lt;script&gt;");
    }
  });

  it("survives a fuzz of hostile fragments (seeded)", () => {
    const next = rng(13);
    for (let round = 0; round < 400; round++) {
      const parts: string[] = [];
      const n = 1 + Math.floor(next() * 24);
      for (let i = 0; i < n; i++) parts.push(HOSTILE[Math.floor(next() * HOSTILE.length)]!);
      const text = parts.join(next() < 0.5 ? "" : " ");
      for (const as of ["div", "span"] as const) {
        let html = "";
        expect(
          () => {
            html = renderText(model, text, as);
          },
          `round ${round}: ${JSON.stringify(text)}`,
        ).not.toThrow();
        expectSafe(html, `round ${round} (${as}): ${JSON.stringify(text)}`);
      }
    }
  });

  it("renders giant tokens without crashing (and in reasonable time)", () => {
    const big = 400_000;
    const cases = [
      "x".repeat(big),
      `\`${"a.b(c,d/".repeat(big / 8)}\``,
      `{{ref:${"A".repeat(big)}}}`,
      `{{ref:${"R".repeat(big)}`,
      "`".repeat(big),
      "*".repeat(big),
      "_a".repeat(big / 2),
      "**a".repeat(big / 3),
      "{{".repeat(big / 2),
      "- item\n".repeat(big / 7),
      "para\n\n".repeat(big / 6),
      "<script>".repeat(big / 8),
      `${"javascript:".repeat(big / 11)}`,
    ];
    const started = performance.now();
    for (const text of cases) {
      let html = "";
      expect(
        () => {
          html = renderText(model, text);
        },
        text.slice(0, 20),
      ).not.toThrow();
      expect(html.length).toBeGreaterThan(0);
      expect(html.toLowerCase()).not.toContain("<script");
    }
    // a parser that went quadratic on any of these would take far longer than a minute. The budget
    // is wide because CI machines differ: about 2.5 s on a laptop, 17.5 s once on a Windows runner.
    expect(performance.now() - started).toBeLessThan(60_000);
  }, 120_000);

  it("gives long inline code break points that join back to the code", () => {
    const code = "router.push(RouteNames.orderStatusPath(orderId), extra: {})";
    const html = renderText(model, `Calls \`${code}\`.`);
    expect(html).toContain("<wbr/>");
    expect(html.replace(/<wbr\/>/g, "")).toContain(code);
  });
});
