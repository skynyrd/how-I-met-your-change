// Moving stories to another disk: a rename fails there (EXDEV), so a story is copied, then removed.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ChangeStory, DiffBundle } from "@himyc/schema";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ failCopy: false }));

vi.mock("node:fs", async (original) => {
  const fs = await original<typeof import("node:fs")>();
  return {
    ...fs,
    // a rename between disks fails; the store's own temporary files are on one disk
    renameSync: (from: string, to: string) => {
      if (String(from).endsWith(".tmp")) return fs.renameSync(from, to);
      throw Object.assign(new Error("cross-device link not permitted"), { code: "EXDEV" });
    },
    cpSync: (from: string, to: string, options: Parameters<typeof fs.cpSync>[2]) => {
      if (!state.failCopy) return fs.cpSync(from, to, options);
      // the disk fills up halfway through a story
      fs.mkdirSync(to, { recursive: true });
      fs.writeFileSync(`${to}/story.json`, "{");
      throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" });
    },
  };
});

const { Store } = await import("../src");

const ID = (n: number) => n.toString(16).padStart(16, "0");

const story = (n: number) =>
  ({
    schemaVersion: 1,
    id: ID(n),
    source: { kind: "local-commit", repoPath: "/Users/me/code/repo", rev: "HEAD" },
    meta: {
      title: `Change ${n}`,
      authors: [],
      baseSha: "a".repeat(40),
      headSha: `${n}`.padStart(40, "c"),
      commits: [],
      linkedIssues: [],
    },
    status: "complete",
    headline: `Change number ${n}`,
    concepts: [],
    teachingOrder: [],
    otherChanges: [],
    classification: {},
    contextFiles: [],
    coverage: { totalUnits: 0, meaningful: 0, supporting: 0, other: 0, unassigned: [] },
    provenance: { pipelineVersion: "t", generatedAt: `2026-10-0${n}T00:00:00Z`, stages: [] },
    warnings: [],
  }) as ChangeStory;

const bundle = {
  inventory: {
    version: 1,
    files: [],
    hunks: [],
    units: [],
    stats: { files: 1, additions: 1, deletions: 0 },
  },
  contextFiles: [],
  contextWindows: [],
  unitToConcept: {},
} as DiffBundle;

afterEach(() => {
  state.failCopy = false;
});

describe("moving stories to another disk", () => {
  it("copies each story, then removes it from the old folder", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-disk-")));
    store.saveStory(story(1), bundle);
    store.saveStory(story(2), bundle);
    writeFileSync(join(store.storyDir(ID(1)), "questions.json"), "[]");
    const folder = join(mkdtempSync(join(tmpdir(), "himyc-other-")), "library");

    expect(store.useStoriesDir(folder)).toEqual({ moved: 2, left: 0 });
    expect(store.listStories().map((s) => s.id)).toEqual([ID(2), ID(1)]);
    expect(readFileSync(join(folder, ID(1), "questions.json"), "utf8")).toBe("[]");
    expect(existsSync(join(store.defaultStoriesDir, ID(1)))).toBe(false);
    expect(existsSync(join(store.defaultStoriesDir, ID(2)))).toBe(false);
  });

  it("leaves no half story behind when the disk fills up, and keeps the old folder", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-disk-")));
    store.saveStory(story(1), bundle);
    const folder = join(mkdtempSync(join(tmpdir(), "himyc-small-")), "library");
    mkdirSync(folder, { recursive: true });
    state.failCopy = true;

    let error: unknown;
    try {
      store.useStoriesDir(folder);
    } catch (e) {
      error = e;
    }
    expect(error).toMatchObject({
      code: "STORE_UNAVAILABLE",
      message: expect.stringMatching(/Moved 0 stories, then stopped/),
      hint: expect.stringMatching(/disk is full.*Choose the folder again/),
    });
    // the story is whole where it was, the library still reads it there, and nothing half-copied is left
    expect(existsSync(join(folder, ID(1)))).toBe(false);
    expect(store.storiesDir).toBe(store.defaultStoriesDir);
    expect(store.loadStory(ID(1))?.story.id).toBe(ID(1));

    // after more room, choosing the folder again finishes the job
    state.failCopy = false;
    expect(store.useStoriesDir(folder)).toEqual({ moved: 1, left: 0 });
    expect(store.listStories().map((s) => s.id)).toEqual([ID(1)]);
  });
});
