import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type ChangeStory, type DiffBundle, EngineError } from "@himyc/schema";
import { describe, expect, it } from "vitest";
import { resolveFolder, Store } from "../src";

const ID = (n: number) => n.toString(16).padStart(16, "0");
const tmp = (name: string) => mkdtempSync(join(tmpdir(), `himyc-${name}-`));

function story(n: number): ChangeStory {
  return {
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
  };
}

const bundle: DiffBundle = {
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
};

const ids = (store: Store) => store.listStories().map((s) => s.id);

describe("where stories are saved", () => {
  it("is the data directory's own folder until one is chosen", () => {
    const root = tmp("default");
    const store = new Store(root);
    expect(store.storiesDir).toBe(join(root, "stories"));
    expect(store.storiesFolder()).toEqual({
      path: join(root, "stories"),
      defaultPath: join(root, "stories"),
      chosen: false,
      usable: true,
      stories: 0,
    });
    store.saveStory(story(1), bundle);
    expect(store.storiesFolder().stories).toBe(1);
    expect(existsSync(join(root, "stories", ID(1), "story.json"))).toBe(true);
  });

  it("saves, lists, reads and deletes stories in the folder that was chosen", () => {
    const root = tmp("data");
    const folder = join(tmp("chosen"), "my", "stories");
    const store = new Store(root);
    expect(store.useStoriesDir(folder)).toEqual({ moved: 0, left: 0 });
    // made on the way, private to the user
    expect(statSync(folder).isDirectory()).toBe(true);
    if (process.platform !== "win32") expect(statSync(folder).mode & 0o077).toBe(0);

    store.saveStory(story(1), bundle);
    store.saveStory(story(2), bundle);
    store.saveAnswer(ID(1), { id: "a1" });
    expect(readdirSync(folder).sort()).toEqual([ID(1), ID(2), "index.json"]);
    expect(existsSync(join(root, "stories"))).toBe(false);
    expect(ids(store)).toEqual([ID(2), ID(1)]);
    expect(store.loadStory(ID(1))?.story.headline).toBe("Change number 1");
    expect(store.answers(ID(1))).toEqual([{ id: "a1" }]);

    // another process reads the same setting from settings.json
    const other = new Store(root);
    expect(other.storiesDir).toBe(folder);
    expect(ids(other)).toEqual([ID(2), ID(1)]);
    expect(other.storiesFolder()).toMatchObject({ path: folder, chosen: true, stories: 2 });

    store.deleteStory(ID(1));
    expect(ids(store)).toEqual([ID(2)]);
    expect(existsSync(join(folder, ID(1)))).toBe(false);
  });

  it("takes the stories saved so far along, and back again", () => {
    const root = tmp("move");
    const store = new Store(root);
    store.saveStory(story(1), bundle);
    store.saveStory(story(2), bundle);
    expect(ids(store)).toEqual([ID(2), ID(1)]);

    const folder = join(tmp("elsewhere"), "library");
    expect(store.useStoriesDir(folder)).toEqual({ moved: 2, left: 0 });
    expect(ids(store)).toEqual([ID(2), ID(1)]);
    expect(store.loadStory(ID(2))?.story.id).toBe(ID(2));
    // the old folder keeps no story and no index
    expect(readdirSync(join(root, "stories"))).toEqual([]);

    expect(store.useStoriesDir(null)).toEqual({ moved: 2, left: 0 });
    expect(store.storiesDir).toBe(join(root, "stories"));
    expect(ids(store)).toEqual([ID(2), ID(1)]);
    expect(readdirSync(folder)).toEqual([]);
    // "the default" is no setting at all
    expect(JSON.parse(readFileSync(join(root, "settings.json"), "utf8"))).not.toHaveProperty(
      "storiesDir",
    );
  });

  it("leaves the stories where they are when asked, and finds them again later", () => {
    const store = new Store(tmp("stay"));
    store.saveStory(story(1), bundle);
    const folder = join(tmp("empty"), "library");
    expect(store.useStoriesDir(folder, { move: false })).toEqual({ moved: 0, left: 0 });
    expect(ids(store)).toEqual([]);
    expect(existsSync(join(store.defaultStoriesDir, ID(1), "story.json"))).toBe(true);
    store.useStoriesDir(null, { move: false });
    expect(ids(store)).toEqual([ID(1)]);
  });

  it("never overwrites: a story the new folder has already stays in the old one", () => {
    const store = new Store(tmp("clash"));
    const folder = join(tmp("shared"), "library");
    store.useStoriesDir(folder);
    store.saveStory(story(1), bundle); // in the new folder
    store.useStoriesDir(null, { move: false });
    store.saveStory(story(1), bundle); // the same story, in the default folder
    store.saveStory(story(2), bundle);
    const marker = join(store.defaultStoriesDir, ID(1), "mine.txt");
    writeFileSync(marker, "old");

    expect(store.useStoriesDir(folder)).toEqual({ moved: 1, left: 1 });
    expect(ids(store)).toEqual([ID(2), ID(1)]);
    // the clashing one was not touched on either side
    expect(readFileSync(marker, "utf8")).toBe("old");
    expect(existsSync(join(folder, ID(1), "mine.txt"))).toBe(false);
    expect(existsSync(join(folder, ID(2), "story.json"))).toBe(true);
  });

  it("refuses a folder it can't use, and keeps the one in use", () => {
    const root = tmp("refuse");
    const store = new Store(root);
    store.saveStory(story(1), bundle);
    const base = tmp("bad");
    const file = join(base, "a-file");
    writeFileSync(file, "x");

    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as EngineError).code;
      }
      return "no error";
    };
    expect(code(() => store.useStoriesDir("relative/folder"))).toBe("INPUT_INVALID");
    expect(code(() => store.useStoriesDir("   "))).toBe("INPUT_INVALID");
    expect(code(() => store.useStoriesDir(file))).toBe("INPUT_INVALID");
    expect(code(() => store.useStoriesDir(join(file, "inside")))).toBe("STORE_UNAVAILABLE");
    // inside the folder in use, or holding it
    expect(code(() => store.useStoriesDir(join(store.storiesDir, "archive")))).toBe(
      "INPUT_INVALID",
    );
    expect(code(() => store.useStoriesDir(root))).toBe("INPUT_INVALID");
    expect(store.storiesDir).toBe(join(root, "stories"));
    expect(ids(store)).toEqual([ID(1)]);
    expect(existsSync(join(store.storiesDir, "archive"))).toBe(false);
  });

  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "says when a folder can't be written to",
    () => {
      const store = new Store(tmp("readonly"));
      const parent = tmp("locked");
      mkdirSync(join(parent, "ro"), { mode: 0o500 });
      let error: unknown;
      try {
        store.useStoriesDir(join(parent, "ro", "stories"));
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(EngineError);
      expect(error).toMatchObject({
        code: "STORE_UNAVAILABLE",
        hint: expect.stringMatching(/permission/),
      });
      expect(store.storiesDir).toBe(store.defaultStoriesDir);
    },
  );

  it("notices when the chosen folder has gone, before a story is told", () => {
    const store = new Store(tmp("gone"));
    const base = tmp("disk");
    const folder = join(base, "stories");
    store.useStoriesDir(folder);
    expect(store.storiesFolder().usable).toBe(true);
    store.ensureStoriesDir();

    // the disk is gone: what was a folder is now a file, so it can't be made again
    rmSync(base, { recursive: true, force: true });
    writeFileSync(base, "not a folder");
    expect(store.storiesFolder()).toMatchObject({ chosen: true, usable: false, stories: 0 });
    expect(store.listStories()).toEqual([]);
    expect(() => store.ensureStoriesDir()).toThrow(/can't save stories/);
    try {
      store.ensureStoriesDir();
    } catch (e) {
      expect((e as EngineError).code).toBe("STORE_UNAVAILABLE");
    }
  });

  it("only deletes a story's own folder, in a folder anyone may have chosen", () => {
    const store = new Store(tmp("careful"));
    const folder = join(tmp("mixed"), "docs");
    store.useStoriesDir(folder);
    mkdirSync(join(folder, ID(7)));
    writeFileSync(join(folder, ID(7), "thesis.txt"), "mine");
    store.deleteStory(ID(7));
    expect(readFileSync(join(folder, ID(7), "thesis.txt"), "utf8")).toBe("mine");
    // and its other files and folders don't count as stories
    expect(store.storiesFolder().stories).toBe(0);
    expect(store.listStories()).toEqual([]);
  });

  it("reads a folder as typed", () => {
    // `resolve` puts a drive in front on Windows, so the expectations go through it too
    expect(resolveFolder("~/stories", "/home/me")).toBe(resolve("/home/me/stories"));
    expect(resolveFolder("~", "/home/me")).toBe(resolve("/home/me"));
    expect(resolveFolder("  /a/b/../c/  ")).toBe(resolve("/a/c"));
    expect(() => resolveFolder("~stories", "/home/me")).toThrow(/not a full path/);
    expect(() => resolveFolder("")).toThrow(/Write the path/);
  });
});

describe("export file names", () => {
  it("are today's until another pattern is chosen", () => {
    const root = tmp("names");
    const store = new Store(root);
    expect(store.exportName()).toBe("{repo}-{change}-story");
    store.saveExportName("{repo}-{title}");
    expect(new Store(root).exportName()).toBe("{repo}-{title}");
    store.saveExportName("  {date}_{title}  ");
    expect(store.exportName()).toBe("{date}_{title}");
    // null, or the default itself, is no setting
    store.saveExportName(null);
    expect(store.exportName()).toBe("{repo}-{change}-story");
    expect(JSON.parse(readFileSync(join(root, "settings.json"), "utf8"))).not.toHaveProperty(
      "exportName",
    );
    store.saveExportName("{title}");
    store.saveExportName("{repo}-{change}-story");
    expect(JSON.parse(readFileSync(join(root, "settings.json"), "utf8"))).not.toHaveProperty(
      "exportName",
    );
  });

  it("refuse a pattern that can't name a file, and keep the one in use", () => {
    const store = new Store(tmp("names-bad"));
    store.saveExportName("{title}");
    expect(() => store.saveExportName("")).toThrow(/Write a name/);
    expect(() => store.saveExportName("{repo}/{title}")).toThrow(/not “\//);
    expect(() => store.saveExportName("report")).toThrow(/at least one part/);
    expect(store.exportName()).toBe("{title}");
  });

  it("fall back to the default when settings.json holds a pattern that can't be used", () => {
    const root = tmp("names-edited");
    writeFileSync(
      join(root, "settings.json"),
      JSON.stringify({ consents: [], exportName: "../x" }),
    );
    expect(new Store(root).exportName()).toBe("{repo}-{change}-story");
  });
});
