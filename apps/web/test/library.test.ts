import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ChangeStory, DiffBundle, type LibraryItem, libraryItem } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { StoryModel } from "../src/data/model";
import { ApiRequestError, errorText, STALE_LINK } from "../src/data/source";
import {
  countParts,
  dateText,
  filterStories,
  modelNames,
  modelsTitle,
  plainTitle,
  reposOf,
} from "../src/home/libraryModel";
import { baseName, crumbs, defaultRange, rel, toldCommits } from "../src/new/browse";
import { modelsSummary } from "../src/new/ModelPicker";
import { buildSteps } from "../src/story/walkthrough";

describe("the folder browser's breadcrumbs", () => {
  it("splits a path into the folders it opens", () => {
    expect(crumbs("/home/me/code")).toEqual([
      { name: "/", path: "/" },
      { name: "home", path: "/home" },
      { name: "me", path: "/home/me" },
      { name: "code", path: "/home/me/code" },
    ]);
    expect(crumbs("/")).toEqual([{ name: "/", path: "/" }]);
    expect(crumbs("C:\\work\\api").map((c) => c.path)).toEqual([
      "C:\\",
      "C:\\work",
      "C:\\work\\api",
    ]);
    expect(baseName("/home/me/code/bolt/")).toBe("bolt");
  });
});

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
  item("1", "bolt", "Lunch orders wait for the `kitchen`"),
  item("2", "bolt", "The menu shows allergens", { sourceLabel: "branch proto-v2" }),
  item("3", "acme/shop", "Retries carry an idempotency key"),
];

describe("library cards and filters", () => {
  it("lists repositories, the most told first", () => {
    expect(reposOf(items).map((r) => [r.name, r.count])).toEqual([
      ["bolt", 2],
      ["acme/shop", 1],
    ]);
  });

  it("keeps two repositories of the same name apart, by their parent folder", () => {
    const twins = [
      item("1", "catalog-api", "a", {
        repo: { name: "catalog-api", full: "/tmp/work/catalog-api", kind: "local" },
      }),
      item("2", "catalog-api", "b", {
        repo: { name: "catalog-api", full: "/tmp/play/catalog-api", kind: "local" },
      }),
      item("3", "catalog-api", "c", {
        repo: { name: "catalog-api", full: "/tmp/play/catalog-api", kind: "local" },
      }),
      item("4", "bolt", "d"),
    ];
    const repos = reposOf(twins);
    expect(repos.map((r) => [r.name, r.key, r.count])).toEqual([
      ["play/catalog-api", "/tmp/play/catalog-api", 2],
      ["bolt", "bolt", 1],
      ["work/catalog-api", "/tmp/work/catalog-api", 1],
    ]);
    expect(filterStories(twins, { repo: "/tmp/work/catalog-api", q: "" }).map((i) => i.id)).toEqual(
      ["1"],
    );
    expect(filterStories(twins, { repo: "bolt", q: "" }).map((i) => i.id)).toEqual(["4"]);
    // the name alone matches neither of the two
    expect(filterStories(twins, { repo: "catalog-api", q: "" })).toEqual([]);
  });

  it("filters by repository and by words in the headline or the change", () => {
    expect(filterStories(items, { repo: "bolt", q: "" }).map((i) => i.id)).toEqual(["1", "2"]);
    expect(filterStories(items, { repo: "", q: "KITCHEN lunch" }).map((i) => i.id)).toEqual(["1"]);
    expect(filterStories(items, { repo: "", q: "proto" }).map((i) => i.id)).toEqual(["2"]);
    expect(filterStories(items, { repo: "acme/shop", q: "lunch" })).toEqual([]);
  });

  it("filters by status: told, in progress (or waiting for you), failed", () => {
    const mixed = [
      item("1", "bolt", "a"),
      item("2", "bolt", "b", { status: "partial" }),
      item("3", "bolt", "c", { status: "running", jobId: "j3" }),
      item("4", "bolt", "d", { status: "failed", jobId: "j4", waitingForSize: true }),
      item("5", "bolt", "e", { status: "failed", jobId: "j5" }),
    ];
    const ids = (status: "told" | "progress" | "failed") =>
      filterStories(mixed, { repo: "", q: "", status }).map((i) => i.id);
    expect(ids("told")).toEqual(["1", "2"]);
    expect(ids("progress")).toEqual(["3", "4"]);
    expect(ids("failed")).toEqual(["5"]);
    expect(filterStories(mixed, { repo: "", q: "", status: "" })).toHaveLength(5);
  });

  it("says which models wrote a story, with versions", () => {
    const i = item("1", "bolt", "x", {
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

  it("titles a running card's models without calls", () => {
    expect(
      modelsTitle(
        item("1", "bolt", "x", { models: [{ model: "opus", label: "Opus 5.5", stages: 0 }] }),
      ),
    ).toBe("Opus 5.5 (opus)");
  });
});

describe("browsing a repository for a new story", () => {
  it("says how long ago, in words that agree with their number", () => {
    const now = Date.parse("2026-10-04T12:00:00Z");
    const ago = (s: number) => new Date(now - s * 1000).toISOString();
    expect(rel(ago(30), now)).toBe("1 minute ago");
    expect(rel(ago(5 * 60), now)).toBe("5 minutes ago");
    expect(rel(ago(3600), now)).toBe("1 hour ago");
    expect(rel(ago(3 * 3600), now)).toBe("3 hours ago");
    expect(rel(ago(86400), now)).toBe("1 day ago");
    expect(rel(ago(4 * 86400), now)).toBe("4 days ago");
    expect(rel("2026-08-01T00:00:00Z", now)).toBe("1 Aug 2026");
  });

  it("offers the branch since it left the default branch, else the last commit", () => {
    expect(defaultRange({ branch: "proto-v2", defaultBranch: "main" })).toEqual({
      base: "main",
      head: "proto-v2",
      mergeBase: true,
    });
    for (const r of [
      { branch: "main", defaultBranch: "main" },
      { branch: null, defaultBranch: "main" },
      { branch: "work", defaultBranch: null },
    ])
      expect(defaultRange(r)).toEqual({ base: "HEAD~1", head: "HEAD", mergeBase: false });
  });

  it("finds the stories already told about a repository's commits", () => {
    const local = (id: string, label: string, extra: Partial<LibraryItem> = {}) =>
      item(id, "bolt", "x", {
        sourceKind: "commit",
        sourceLabel: label,
        repo: { name: "bolt", full: "/Users/me/bolt", kind: "local" },
        ...extra,
      });
    const told = toldCommits(
      [
        local("new", "commit 85b44e2"),
        local("old", "commit 85b44e2"), // older: the newest story wins
        local("pr", "commit 1234567 · PR #12"),
        local("run", "commit 7654321", { jobId: "j", status: "running" }),
        local("bad", "commit 0000000", { status: "failed" }),
        local("elsewhere", "commit abcdef0", {
          repo: { name: "bolt", full: "/Users/me/other/bolt", kind: "local" },
        }),
        local("range", "main...feature", { sourceKind: "range" }),
      ],
      "/Users/me/bolt/",
    );
    expect([...told].map(([sha, i]) => [sha, i.id])).toEqual([
      ["85b44e2", "new"],
      ["1234567", "pr"],
    ]);
  });

  it("says the models from Settings in one line", () => {
    const opus = { model: "opus", label: "Opus 5.5" };
    expect(modelsSummary({ main: opus, light: opus, questions: opus })).toBe(
      "Opus 5.5 · default effort for the analysis, writing and sorting",
    );
    expect(
      modelsSummary({
        main: { ...opus, effort: "xhigh" },
        light: { model: "sonnet", label: "Sonnet 5.5" },
        questions: opus,
      }),
    ).toBe("Opus 5.5 · xhigh effort; sorting with Sonnet 5.5 · default effort");
  });
});

describe("errorText", () => {
  it("says how to get a fresh link instead of the engine's token message", () => {
    const stale = new ApiRequestError(401, {
      code: "FORBIDDEN",
      message: "Missing or wrong access token",
    });
    expect(errorText(stale)).toBe(STALE_LINK);
    expect(STALE_LINK).toContain("pnpm himyc open");
  });

  it("keeps every other message as it is", () => {
    const noToken = new ApiRequestError(401, {
      code: "NO_TOKEN",
      message: "Open stories through the link himyc prints.",
    });
    expect(errorText(noToken)).toBe("Open stories through the link himyc prints.");
    const missing = new ApiRequestError(400, {
      code: "SOURCE_NOT_FOUND",
      message: "No folder at /x",
    });
    expect(errorText(missing)).toBe("No folder at /x");
    expect(errorText(new Error("Failed to fetch"))).toBe("Failed to fetch");
  });
});
