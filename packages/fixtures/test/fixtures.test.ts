import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle, validateStory } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { partialVariant, STORY_BUILDERS } from "../src";

const data = join(import.meta.dirname, "..", "data");
const index = JSON.parse(readFileSync(join(data, "index.json"), "utf8")) as { name: string }[];

describe("committed fixture stories", () => {
  it.each(index.map((i) => i.name))("%s parses and validates", (name) => {
    const raw = JSON.parse(readFileSync(join(data, `${name}.json`), "utf8"));
    const story = ChangeStory.parse(raw.story);
    const bundle = DiffBundle.parse(raw.bundle);
    expect(validateStory({ ...story, status: "complete" }, bundle.inventory)).toEqual([]);
  });

  it.each(Object.keys(STORY_BUILDERS))(
    "%s is up to date with its builder (run `pnpm fixtures:build`)",
    async (name) => {
      const built = await STORY_BUILDERS[name]!();
      const committed = JSON.parse(readFileSync(join(data, `${name}.json`), "utf8"));
      expect(JSON.parse(JSON.stringify({ story: built.story, bundle: built.bundle }))).toEqual(
        committed,
      );
    },
  );

  it("covers every layout and block type across the fixtures", async () => {
    const stories = await Promise.all([
      ...Object.values(STORY_BUILDERS).map((b) => b()),
      partialVariant(),
    ]);
    const layouts = new Set(
      stories.flatMap((f) => f.story.concepts.map((c) => c.presentation.layout)),
    );
    for (const l of ["prose-then-excerpt", "code-stage", "ref-tour", "before-after-code"])
      expect(layouts).toContain(l);
    const blocks = new Set(
      stories.flatMap((f) =>
        [...(f.story.problem?.body ?? []), ...f.story.concepts.flatMap((c) => c.body)].map(
          (b) => b.type,
        ),
      ),
    );
    for (const b of ["prose", "diagram", "excerpt"]) expect(blocks).toContain(b);
    expect(stories.some((f) => f.story.problem?.evidenceSummary === "undocumented")).toBe(true);
    expect(stories.some((f) => f.story.status === "partial")).toBe(true);
  });
});
