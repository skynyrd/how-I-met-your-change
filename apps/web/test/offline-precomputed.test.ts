import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, type DiagramSpec } from "@himyc/schema";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  installPrecomputedTokens,
  SYNTAX_CLASSES,
  type Tok,
  useTokens,
} from "../src/code/highlight";
import { simpleLayout } from "../src/diagram/fallback";
import {
  installPrecomputedLayouts,
  type Layout,
  layoutDiagram,
  layoutKey,
  precomputeLayouts,
  useLayout,
} from "../src/diagram/layout";
import { sequenceLayout } from "../src/diagram/sequence";
import { storyDiagrams } from "../src/export/build";

// This file installs precomputed layouts and tokens (module state), so it
// keeps to itself: the offline page lays out and colors from its tables,
// never with ELK or Shiki.

const story = ChangeStory.parse(
  JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data/retry-idempotency.json"),
      "utf8",
    ),
  ).story,
);
const [first, second] = storyDiagrams(story).filter((d) => d.kind !== "sequence");

function renderLayout(spec: DiagramSpec | null): Layout | null {
  let out: Layout | null = null;
  function Probe() {
    out = useLayout(spec);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return out;
}

const plain = (l: Layout) => ({
  width: l.width,
  height: l.height,
  nodes: [...l.nodes.values()].map(({ id, x, y, w, h }) => ({ id, x, y, w, h })),
  edges: l.edges.map((e) => ({ key: e.key, points: e.points })),
});

describe("layout keys", () => {
  it("change with what is drawn, not with the diagram's id or caption", () => {
    const spec = first!;
    expect(layoutKey({ ...spec, id: "other", title: "Another caption" } as DiagramSpec)).toBe(
      layoutKey(spec),
    );
    const relabelled = {
      ...spec,
      nodes: spec.nodes.map((n, i) => (i ? n : { ...n, label: `${n.label}!` })),
    };
    expect(layoutKey(relabelled)).not.toBe(layoutKey(spec));
    expect(layoutKey({ ...spec, kind: "sequence" })).not.toBe(layoutKey(spec));
  });
});

describe("layouts on an offline page", () => {
  it("lays out on the page only once a layout is known (live reader, before ELK answers)", () => {
    expect(renderLayout(null)).toBeNull();
    expect(renderLayout(first!)).toBeNull();
    const seq: DiagramSpec = { ...first!, kind: "sequence" };
    expect(plain(renderLayout(seq)!)).toEqual(plain(sequenceLayout(seq)));
  });

  it("come from the precomputed table, and a diagram missing from it gets the simple layout", async () => {
    const [exported] = await precomputeLayouts([first!]);
    // as it travels in the file: JSON
    installPrecomputedLayouts(JSON.parse(JSON.stringify([exported])));

    const shown = renderLayout(first!)!;
    expect(shown).not.toBeNull();
    expect(plain(shown)).toEqual({
      width: exported!.width,
      height: exported!.height,
      nodes: exported!.nodes,
      edges: exported!.edges.map((e) => ({ key: e.key, points: e.points })),
    });
    expect(shown.nodes).toBeInstanceOf(Map);
    expect(shown.groups).toEqual(exported!.groups ?? []);

    // not in the table: drawn at once without ELK
    const missing = renderLayout(second!)!;
    expect(plain(missing)).toEqual(plain(simpleLayout(second!)));
    expect(plain(await layoutDiagram(second!))).toEqual(plain(simpleLayout(second!)));
  });
});

describe("code colors on an offline page", () => {
  function renderTokens(lines: string[], language: string): Tok[][] | null {
    let out: Tok[][] | null = null;
    function Probe() {
      out = useTokens(lines, language);
      return null;
    }
    renderToStaticMarkup(createElement(Probe));
    return out;
  }

  it("are not there on first render in the live reader (Shiki answers later)", () => {
    expect(renderTokens(["const a = 1;"], "typescript")).toBeNull();
  });

  it("are there on first render from the table; unknown lines plain, unknown languages none", () => {
    // runs of [length, class index]: "const" in class 1, the rest plain (class 0)
    installPrecomputedTokens({ typescript: { "const a = 1;": [5, 1, 7, 0] } });
    expect(renderTokens(["const a = 1;", "", "brandNew()"], "typescript")).toEqual([
      [
        { content: "const", cls: SYNTAX_CLASSES[1] },
        { content: " a = 1;", cls: "fg" },
      ],
      [],
      [{ content: "brandNew()", cls: "fg" }],
    ]);
    expect(renderTokens(["fn main() {}"], "rust")).toBeNull();
  });

  it("are dropped for a line whose runs do not add up to it (a damaged table)", () => {
    installPrecomputedTokens({ typescript: { "let b = 2;": [3, 1, 99, 0] } });
    expect(renderTokens(["let b = 2;"], "typescript")).toEqual([
      [{ content: "let b = 2;", cls: "fg" }],
    ]);
  });
});
