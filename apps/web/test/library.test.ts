import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle, type LibraryItem, libraryItem } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import {
  countParts,
  dateText,
  filterStories,
  modelNames,
  modelsTitle,
  plainTitle,
  reposOf,
} from "../src/home/libraryModel";
import { buildSteps } from "../src/story/walkthrough";

const item = (id: string, repo: string, title: string, extra: Partial<LibraryItem> = {}) =>
  ({
    id,
    title,
    source: `${repo}@abc`,
    generatedAt: "2026-10-01T00:00:00Z",
    status: "complete",
    repo: { name: repo, full: `/Users/me/${repo}`, kind: "local" },
    ...extra,
  }) satisfies LibraryItem;

const items = [
  item("1", "bovi", "Lunch orders wait for the `kitchen`"),
  item("2", "bovi", "The menu shows allergens", { sourceLabel: "branch proto-v2" }),
  item("3", "acme/shop", "Retries carry an idempotency key"),
];

describe("library cards and filters", () => {
  it("lists repositories, the most told first", () => {
    expect(reposOf(items).map((r) => [r.name, r.count])).toEqual([
      ["bovi", 2],
      ["acme/shop", 1],
    ]);
  });

  it("filters by repository and by words in the headline or the change", () => {
    expect(filterStories(items, { repo: "bovi", q: "" }).map((i) => i.id)).toEqual(["1", "2"]);
    expect(filterStories(items, { repo: "", q: "KITCHEN lunch" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterStories(items, { repo: "", q: "proto" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterStories(items, { repo: "acme/shop", q: "lunch" })).toEqual([]);
  });

  it("says which models wrote a story, with versions", () => {
    const i = item("1", "bovi", "x", {
      models: [
        {
          model: "opus",
          servedModel: "claude-opus-5-5",
          label: "Opus 5.5",
          efforts: ["high"],
          stages: 7,
        },
        { model: "claude-haiku-4-5-20251001", label: "Haiku 4.5", stages: 1 },
      ],
      files: 47,
      steps: 9,
      warnings: 20,
    });
    expect(modelNames(i)).toEqual(["Opus 5.5", "Haiku 4.5"]);
    expect(modelsTitle(i)).toBe(
      "Opus 5.5 (claude-opus-5-5, effort high): 7 calls\nHaiku 4.5 (claude-haiku-4-5-20251001): 1 call",
    );
    expect(countParts(i)).toEqual(["47 files", "9 steps", "20 warnings"]);
    expect(countParts(item("2", "x", "y", { files: 1, steps: 1 }))).toEqual(["1 file", "1 step"]);
    expect(plainTitle("`pageCount()` rounds up")).toBe("pageCount() rounds up");
  });

  it("dates changes plainly and recent stories relatively", () => {
    const now = new Date(2026, 9, 4, 12);
    expect(dateText(new Date(2026, 9, 4, 1).toISOString(), now, true)).toBe("today");
    expect(dateText(new Date(2026, 9, 3, 23).toISOString(), now, true)).toBe("yesterday");
    expect(dateText(new Date(2026, 8, 30, 9).toISOString(), now, true)).toBe("4 days ago");
    expect(dateText(new Date(2026, 8, 2, 9).toISOString(), now, true)).toMatch(/^2 Sept?$/);
    expect(dateText(new Date(2025, 11, 24).toISOString(), now)).toBe("24 Dec 2025");
    expect(dateText("not a date", now)).toBe("");
  });

  it("counts the same steps as the reader's stepper", () => {
    for (const name of ["retry-idempotency", "pagination-fix", "retry-idempotency-partial"]) {
      const raw = JSON.parse(
        readFileSync(
          join(import.meta.dirname, "../../../packages/fixtures/data", `${name}.json`),
          "utf8",
        ),
      );
      const story = ChangeStory.parse(raw.story);
      const bundle = DiffBundle.parse(raw.bundle);
      expect(libraryItem(story, bundle.inventory.stats).steps, name).toBe(
        buildSteps(new StoryModel(story, bundle)).length,
      );
    }
  });
});
