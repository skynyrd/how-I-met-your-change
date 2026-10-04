import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { installPrecomputedTokens, precomputeTokens, tokenize } from "../src/code/highlight";
import { StoryModel } from "../src/data/model";
import { decodeExportData } from "../src/data/source";
import { simpleLayout } from "../src/diagram/fallback";
import { codeBlocks, storyDiagrams } from "../src/export/build";
import { inlineFontRule } from "../src/export/fonts";

function load(name: string) {
  const raw = JSON.parse(
    readFileSync(
      join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
      "utf8",
    ),
  );
  return new StoryModel(ChangeStory.parse(raw.story), DiffBundle.parse(raw.bundle));
}

describe("offline page data (Epic 16)", () => {
  const model = load("retry-idempotency");

  it("collects every diagram and every hunk's code", () => {
    // problem flow, solution before/after, big picture
    expect(storyDiagrams(model.story).map((d) => d.id)).toHaveLength(4);
    const blocks = codeBlocks(model);
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.flatMap((b) => b.lines)).toContain('import { idempotencyKey } from "./keys";');
  });

  it("highlights from precomputed tokens exactly like Shiki, dedented lines too", async () => {
    const code = [
      "export function charge(order: Order) {",
      '  const key = idempotencyKey(order); // "same" key',
      "",
      "  return key;",
      "}",
      // lines that are names of Object.prototype members are lines like any other
      "constructor",
      "__proto__",
    ];
    const live = await tokenize(code.join("\n"), "typescript");
    const table = await precomputeTokens([{ language: "typescript", lines: code }]);
    expect(Object.keys(table)).toEqual(["typescript"]);
    expect(JSON.stringify(table).length).toBeLessThan(JSON.stringify(live).length);

    installPrecomputedTokens(table); // from here on, no Shiki
    expect(await tokenize(code.join("\n"), "typescript")).toEqual(live);
    const [dedented] = (await tokenize(code[1]!.trimStart(), "typescript"))!;
    expect(dedented!.map((t) => t.content).join("")).toBe(code[1]!.trimStart());
    expect(dedented!.find((t) => t.content.includes("same"))?.cls).toBe(
      live![1]!.find((t) => t.content.includes("same"))?.cls,
    );
    // unknown lines stay plain; unknown languages aren't highlighted at all
    expect(await tokenize("brandNew(1)", "typescript")).toEqual([
      [{ content: "brandNew(1)", cls: "fg" }],
    ]);
    expect(await tokenize("fn main() {}", "rust")).toBeNull();
  });

  it("embeds a theme's WOFF2 font and drops sources outside the file", () => {
    const rule =
      '@font-face { font-family: "IBM Plex Serif"; font-weight: 400; src: url("/assets/plex-400.woff2") format("woff2"), url("/assets/plex-400.woff") format("woff"); unicode-range: U+0-FF; }';
    const out = inlineFontRule(rule, "data:font/woff2;base64,AAAA");
    expect(out).toBe(
      '@font-face { font-family: "IBM Plex Serif"; font-weight: 400; src: url(data:font/woff2;base64,AAAA) format("woff2"); unicode-range: U+0-FF; }',
    );
    expect(
      inlineFontRule(
        '@font-face { font-family: "Inter Variable"; src: url(/assets/inter.woff2) format("woff2-variations"); }',
        "data:x",
      ),
    ).toContain('src: url(data:x) format("woff2-variations")');
  });

  it("reads the embedded story, plain or gzipped", async () => {
    const value = { story: { headline: "Ends here </script>" }, n: [1, 2, 3] };
    const json = JSON.stringify(value);
    expect(await decodeExportData("application/json", json)).toEqual(value);
    const gz = new Uint8Array(
      await new Response(
        new Blob([json]).stream().pipeThrough(new CompressionStream("gzip")),
      ).arrayBuffer(),
    );
    const b64 = Buffer.from(gz).toString("base64");
    expect(await decodeExportData("application/x-himyc+gzip-base64", b64)).toEqual(value);
  });

  it("lays out diagrams without ELK when nothing was precomputed", () => {
    for (const spec of storyDiagrams(model.story)) {
      const l = simpleLayout(spec);
      const boxes = [...l.nodes.values()];
      expect(boxes).toHaveLength(spec.nodes.length);
      for (const a of boxes)
        for (const b of boxes)
          if (a !== b)
            expect(
              a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
            ).toBe(true);
      for (const box of boxes) {
        expect(box.x + box.w).toBeLessThanOrEqual(l.width);
        expect(box.y + box.h).toBeLessThanOrEqual(l.height);
      }
      expect(l.edges.every((e) => e.points.length >= 2)).toBe(true);
    }
  });
});
