import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ChangeStory,
  type DiffBundle,
  LIBRARY_CARD_VERSION,
  LibraryItem,
} from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { Store } from "../src";

const ID = (n: number) => n.toString(16).padStart(16, "0");

function story(n: number, patch: Partial<ChangeStory> = {}): ChangeStory {
  return {
    schemaVersion: 1,
    id: ID(n),
    source: { kind: "local-commit", repoPath: `/Users/me/code/repo${n % 2}`, rev: "HEAD" },
    meta: {
      title: `Change ${n}`,
      authors: [],
      baseSha: "a".repeat(40),
      headSha: `${n}`.padStart(40, "c"),
      commits: [],
      linkedIssues: [],
      createdAt: "2026-09-01T00:00:00Z",
    },
    status: "complete",
    headline: `Change number ${n}`,
    concepts: [],
    teachingOrder: [],
    otherChanges: [],
    classification: {},
    contextFiles: [],
    coverage: { totalUnits: 0, meaningful: 0, supporting: 0, other: 0, unassigned: [] },
    provenance: {
      pipelineVersion: "t",
      generatedAt: `2026-10-0${n}T00:00:00Z`,
      stages: [
        {
          name: "structure",
          runner: "claude-code-cli",
          model: "opus",
          servedModel: "claude-opus-5-5",
          durationMs: 1,
          cached: false,
        },
      ],
    },
    warnings: [],
    ...patch,
  };
}

const bundle = (files: number): DiffBundle => ({
  inventory: {
    version: 1,
    files: [],
    hunks: [],
    units: [],
    stats: { files, additions: 1, deletions: 0 },
  },
  contextFiles: [],
  contextWindows: [],
  unitToConcept: {},
});

describe("the library index (Epic 16 D16.6)", () => {
  it("keeps one card per story, newest first, with what the cards need", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    expect(store.listStories()).toEqual([]);
    store.saveStory(story(1), bundle(3));
    store.saveStory(story(2, { status: "partial" }), bundle(40));
    const list = store.listStories();
    expect(list.map((s) => s.id)).toEqual([ID(2), ID(1)]);
    for (const item of list) expect(LibraryItem.parse(item)).toEqual(item);
    expect(list[0]).toMatchObject({
      title: "Change number 2",
      status: "partial",
      repo: { name: "repo0", full: "/Users/me/code/repo0" },
      sourceLabel: `commit ${"c".repeat(7)}`,
      files: 40,
      models: [{ label: "Opus 5.5" }],
    });
    const index = JSON.parse(readFileSync(join(store.root, "stories", "index.json"), "utf8"));
    expect(Object.keys(index.items).sort()).toEqual([ID(1), ID(2)]);
  });

  it("reads the index, not the stories, while they are unchanged", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    store.saveStory(story(1), bundle(3));
    // a card edited in the index shows that the story file wasn't read again
    const path = join(store.root, "stories", "index.json");
    const index = JSON.parse(readFileSync(path, "utf8"));
    index.items[ID(1)].item.title = "from the index";
    writeFileSync(path, JSON.stringify(index));
    expect(store.listStories()[0]!.title).toBe("from the index");
    // a rewritten story is read again
    store.saveStory(story(1, { headline: "Told again" }), bundle(3));
    expect(store.listStories()[0]!.title).toBe("Told again");
  });

  it("adds stories it doesn't know, drops deleted ones and skips strays", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    store.saveStory(story(1), bundle(3));
    // a story saved by an older version (no index entry), and a broken one
    const dir = join(store.root, "stories", ID(3));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "story.json"), JSON.stringify(story(3)));
    writeFileSync(join(dir, "bundle.json"), JSON.stringify(bundle(7)));
    mkdirSync(join(store.root, "stories", "junk"));
    writeFileSync(join(store.root, "stories", "junk", "story.json"), "{not json");
    const list = store.listStories();
    expect(list.map((s) => [s.id, s.files])).toEqual([
      [ID(3), 7],
      [ID(1), 3],
    ]);
    store.deleteStory(ID(1));
    expect(store.listStories().map((s) => s.id)).toEqual([ID(3)]);
    const index = JSON.parse(readFileSync(join(store.root, "stories", "index.json"), "utf8"));
    expect(Object.keys(index.items).sort()).toEqual([ID(3), "junk"]);
    expect(index.items.junk.item).toBeNull(); // remembered as unreadable, not read every time
  });

  it("recovers from a damaged index", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    store.saveStory(story(1), bundle(3));
    writeFileSync(join(store.root, "stories", "index.json"), "{oops");
    expect(store.listStories().map((s) => s.id)).toEqual([ID(1)]);
  });

  it("rebuilds cards made by another version of libraryItem()", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    store.saveStory(story(1), bundle(3));
    const path = join(store.root, "stories", "index.json");
    const index = JSON.parse(readFileSync(path, "utf8"));
    expect(index.version).toBe(LIBRARY_CARD_VERSION);
    index.version = LIBRARY_CARD_VERSION - 1;
    index.items[ID(1)].item.title = "an old card";
    writeFileSync(path, JSON.stringify(index));
    expect(store.listStories()[0]!.title).toBe("Change number 1");
  });

  it("doesn't read a story it can't understand on every listing", () => {
    const store = new Store(mkdtempSync(join(tmpdir(), "himyc-lib-")));
    store.saveStory(story(1), bundle(3));
    const dir = join(store.root, "stories", ID(2));
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "story.json"), JSON.stringify({ headline: "no provenance" }));
    expect(store.listStories().map((s) => s.id)).toEqual([ID(1)]);
    const path = join(store.root, "stories", "index.json");
    const before = statSync(path).mtimeMs;
    expect(store.listStories().map((s) => s.id)).toEqual([ID(1)]);
    expect(statSync(path).mtimeMs).toBe(before); // nothing new: the index isn't rewritten
  });
});
