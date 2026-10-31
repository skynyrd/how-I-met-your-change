import { describe, expect, it } from "vitest";
import {
  LibraryItem,
  libraryItem,
  libraryModels,
  libraryRepo,
  libraryRepoFromInput,
  librarySource,
  type StageRecord,
} from "../src";
import { tinyStory } from "./helpers";

const stage = (name: string, model: string, extra: Partial<StageRecord> = {}): StageRecord => ({
  name,
  runner: "claude-code-cli",
  model,
  durationMs: 1,
  cached: false,
  ...extra,
});

describe("library cards", () => {
  it("names the repository by its folder or owner/repo, never the home path", () => {
    expect(
      libraryRepo({ kind: "local-commit", repoPath: "/Users/me/Workspace/Bolt/bolt", rev: "HEAD" }),
    ).toEqual({ name: "bolt", full: "/Users/me/Workspace/Bolt/bolt", kind: "local" });
    expect(
      libraryRepo({ kind: "local-range", repoPath: "C:\\code\\app\\", base: "a", head: "b" }).name,
    ).toBe("app");
    expect(
      libraryRepo({
        kind: "github-pr",
        host: "github.com",
        owner: "acme",
        repo: "shop",
        number: 4,
      }),
    ).toEqual({ name: "acme/shop", full: "github.com/acme/shop", kind: "github" });
  });

  it("labels the change: PR, commit (resolved), branch or range", () => {
    const gh = { host: "github.com", owner: "o", repo: "r" };
    expect(librarySource({ kind: "github-pr", ...gh, number: 12 })).toEqual({
      kind: "pr",
      label: "PR #12",
    });
    expect(librarySource({ kind: "github-commit", ...gh, sha: "5975565abcdef0" }).label).toBe(
      "commit 5975565",
    );
    // "HEAD" means little later: the commit it resolved to does
    expect(
      librarySource({ kind: "local-commit", repoPath: "/r", rev: "HEAD" }, "2130268aaaaaaa").label,
    ).toBe("commit 2130268");
    expect(librarySource({ kind: "local-commit", repoPath: "/r", rev: "v1.2" }, "zz").label).toBe(
      "commit v1.2",
    );
    expect(
      librarySource({
        kind: "local-range",
        repoPath: "/r",
        base: "main",
        head: "feature/x",
        mergeBase: true,
      }),
    ).toEqual({ kind: "branch", label: "branch feature/x" });
    expect(librarySource({ kind: "local-range", repoPath: "/r", base: "v1", head: "v2" })).toEqual({
      kind: "range",
      label: "v1..v2",
    });
    expect(
      librarySource({
        kind: "local-commit",
        repoPath: "/r",
        rev: "abc1234",
        enrichedFrom: { ...gh, number: 9 },
      }).label,
    ).toBe("commit abc1234 · PR #9");
  });

  it("lists models with versions, the one that wrote most first", () => {
    const models = libraryModels([
      stage("triage:1", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
      stage("triage:2", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
      stage("triage:3", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
      stage("structure", "opus", { servedModel: "claude-opus-5-5", effort: "high" }),
      stage("concept:C1", "opus", { servedModel: "claude-opus-5-5", effort: "high" }),
      stage("synthesis", "opus", { servedModel: "claude-opus-5-5", effort: "max" }),
    ]);
    expect(models.map((m) => m.label)).toEqual(["Opus 5.5", "Haiku 4.5"]);
    expect(models[0]).toMatchObject({
      model: "opus",
      servedModel: "claude-opus-5-5",
      // the effort the story was told at: narrow calls run capped below it
      efforts: ["max"],
      stages: 3,
    });
    expect(models[1]!.efforts).toBeUndefined();
    // without a reported model the alias is all there is
    expect(libraryModels([stage("structure", "sonnet")])[0]!.label).toBe("Sonnet");
    // … unless the same request was served elsewhere in the story (a cached stage)
    const cached = libraryModels([
      stage("structure", "opus", { cached: true }),
      stage("narrative", "opus", { servedModel: "claude-opus-5-5" }),
      stage("triage", "haiku", { servedModel: "claude-haiku-4-5-20251001" }),
    ]);
    expect(cached.map((m) => [m.label, m.servedModel, m.stages])).toEqual([
      ["Opus 5.5", "claude-opus-5-5", 2],
      ["Haiku 4.5", "claude-haiku-4-5-20251001", 1],
    ]);
    // … and only when that is unambiguous
    expect(
      libraryModels([
        stage("structure", "opus"),
        stage("narrative", "opus", { servedModel: "claude-opus-5-5" }),
        stage("synthesis", "opus", { servedModel: "claude-opus-5-1" }),
      ]).map((m) => m.label),
    ).toEqual(["Opus", "Opus 5.5", "Opus 5.1"]);
    expect(libraryModels([{ ...stage("hand-written", "—"), runner: "human" }])[0]!.label).toBe(
      "Hand-written",
    );
  });

  it("builds a card from a story and its diff stats", () => {
    const story = tinyStory();
    story.meta.mergedAt = "2026-09-02T10:00:00Z";
    story.meta.headSha = "9f8e7d6c5b4a39281706f5e4d3c2b1a0f9e8d7c6";
    story.status = "partial";
    story.warnings = [{ code: "W", message: "x" }];
    story.provenance.stages = [stage("structure", "opus", { servedModel: "claude-opus-5-5" })];
    const item = libraryItem(story, { files: 2, additions: 3, deletions: 2 });
    expect(LibraryItem.parse(item)).toEqual(item);
    expect(item).toMatchObject({
      id: "s1",
      title: story.headline,
      source: "/repo@HEAD",
      status: "partial",
      repo: { name: "repo", kind: "local" },
      sourceKind: "commit",
      sourceLabel: "commit 9f8e7d6", // HEAD, resolved
      changedAt: "2026-09-02T10:00:00Z",
      files: 2,
      steps: 3, // problem, one concept, other changes
      warnings: 1,
    });
    expect(item.models?.map((m) => m.label)).toEqual(["Opus 5.5"]);
  });

  it("guesses the repository of a story still being told from its input", () => {
    expect(libraryRepoFromInput("https://github.com/acme/shop/pull/12")?.name).toBe("acme/shop");
    expect(libraryRepoFromInput("acme/shop#12")?.name).toBe("acme/shop");
    expect(libraryRepoFromInput("github.com/acme/shop")?.name).toBe("acme/shop");
    expect(libraryRepoFromInput("~/code/app@a1b2c3")).toEqual({
      name: "app",
      full: "~/code/app",
      kind: "local",
    });
    expect(libraryRepoFromInput("/Users/me/bolt")?.name).toBe("bolt");
    expect(libraryRepoFromInput("HEAD~1")).toBeUndefined();
    expect(libraryRepoFromInput(".")).toBeUndefined();
  });
});
