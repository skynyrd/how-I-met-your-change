import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, parse } from "node:path";
import { FixtureRepo } from "@himyc/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { absolute, listDir, repoLog, repoRev, repoSummary } from "../src/browse";

describe("absolute", () => {
  it("expands ~ to the home folder and defaults to it", () => {
    expect(absolute(undefined)).toBe(homedir());
    expect(absolute("   ")).toBe(homedir());
    expect(absolute("~")).toBe(homedir());
    expect(absolute(" ~/code ")).toBe(join(homedir(), "code"));
  });

  it("refuses relative paths, including ~user", () => {
    for (const p of ["code", "./code", "../etc", "~other/code"])
      expect(() => absolute(p)).toThrow(expect.objectContaining({ code: "INPUT_INVALID" }));
  });

  it("normalizes dot segments", () => {
    const root = parse(process.cwd()).root;
    expect(absolute(join(root, "a", "..", "b", ".", "c"))).toBe(join(root, "b", "c"));
  });
});

describe("listDir", () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "himyc-browse-"));
    for (const d of [
      "zeta",
      "Alpha",
      ".secret",
      "node_modules",
      "beta-repo/.git",
      "alpha-repo/.git",
    ])
      mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "file.txt"), "not a folder");
    if (process.platform !== "win32") symlinkSync(join(dir, "nowhere"), join(dir, "dangling"));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("lists folders only: repositories first, then by name, without hidden ones", () => {
    const l = listDir(dir, []);
    expect(l.entries.map((e) => [e.name, e.isRepo])).toEqual([
      ["alpha-repo", true],
      ["beta-repo", true],
      ["Alpha", false],
      ["zeta", false],
    ]);
    expect(l).toMatchObject({ path: dir, isRepo: false, home: homedir() });
    expect(l.entries[0]!.path).toBe(join(dir, "alpha-repo"));
  });

  it("marks the folder itself as a repository and names its parent", () => {
    const l = listDir(join(dir, "alpha-repo"), []);
    expect(l).toMatchObject({ isRepo: true, parent: dir, entries: [] });
  });

  it("has no parent at the file system root", () => {
    expect(listDir(parse(dir).root, []).parent).toBeNull();
  });

  it("keeps only recent repositories that still exist", () => {
    const gone = join(dir, "deleted-repo");
    expect(listDir(dir, [join(dir, "alpha-repo"), gone]).recent).toEqual([join(dir, "alpha-repo")]);
  });

  it("refuses files and missing folders", () => {
    for (const p of [join(dir, "file.txt"), join(dir, "missing")])
      expect(() => listDir(p, [])).toThrow(
        expect.objectContaining({ code: "SOURCE_NOT_FOUND", message: `Can't open ${p}` }),
      );
  });
});

describe("repository summaries and history", () => {
  let repo: FixtureRepo;
  let first: string;
  let merge: string;

  beforeAll(() => {
    repo = new FixtureRepo();
    first = repo.commit("first", { "a.txt": "1\n" });
    repo.git("checkout", "-q", "-b", "side");
    repo.commit("side work", { "b.txt": "1\n" });
    repo.git("checkout", "-q", "main");
    repo.commit("main work", { "c.txt": "1\n" });
    repo.git("merge", "-q", "--no-ff", "-m", "Merge side", "side");
    merge = repo.head();
    repo.git("tag", "v1");
    mkdirSync(join(repo.dir, "deep", "inside"), { recursive: true });
  });
  afterAll(() => repo.dispose());

  it("summarizes from a subfolder: root, current branch and branches", async () => {
    const s = await repoSummary(join(repo.dir, "deep", "inside"));
    const root = repo.git("rev-parse", "--show-toplevel").trim();
    expect(s).toMatchObject({ root, branch: "main", headSha: merge, defaultBranch: "main" });
    expect(s.branches.map((b) => [b.name, b.current])).toEqual(
      expect.arrayContaining([
        ["main", true],
        ["side", false],
      ]),
    );
    expect(s.branches.find((b) => b.name === "main")).toMatchObject({
      sha: merge,
      subject: "Merge side",
    });
  });

  it("names no branch when HEAD is detached", async () => {
    repo.git("checkout", "-q", "--detach", first);
    try {
      expect(await repoSummary(repo.dir)).toMatchObject({ branch: null, headSha: first });
    } finally {
      repo.git("checkout", "-q", "main");
    }
  });

  it("takes the default branch from origin/HEAD when there is one", async () => {
    repo.git("update-ref", "refs/remotes/origin/side", repo.git("rev-parse", "side").trim());
    repo.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/side");
    try {
      expect((await repoSummary(repo.dir)).defaultBranch).toBe("side");
    } finally {
      repo.git("symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
      repo.git("update-ref", "-d", "refs/remotes/origin/side");
    }
  });

  it("has no default branch when none of the usual names exist", async () => {
    const r = new FixtureRepo();
    try {
      // switch the unborn branch before the first commit: "work" is the only branch
      r.git("symbolic-ref", "HEAD", "refs/heads/work");
      r.commit("x", { "x.txt": "x\n" });
      const s = await repoSummary(r.dir);
      expect(s).toMatchObject({ defaultBranch: null, branch: "work" });
      expect(s.branches.map((b) => b.name)).toEqual(["work"]);
    } finally {
      r.dispose();
    }
  });

  it("summarizes a repository with no commits yet", async () => {
    const r = new FixtureRepo();
    try {
      expect(await repoSummary(r.dir)).toMatchObject({
        headSha: "",
        branch: "main",
        branches: [],
        defaultBranch: null,
      });
    } finally {
      r.dispose();
    }
  });

  it("refuses a folder outside any repository", async () => {
    const plain = mkdtempSync(join(tmpdir(), "himyc-plain-"));
    try {
      await expect(repoSummary(plain)).rejects.toMatchObject({
        code: "SOURCE_NOT_FOUND",
        message: `${plain} is not a git repository`,
      });
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });

  it("resolves a revision to its commit", async () => {
    expect(await repoRev(repo.dir, "v1")).toEqual({ sha: merge, short: merge.slice(0, 7) });
    expect(await repoRev(repo.dir, "HEAD~1")).toMatchObject({ sha: expect.any(String) });
  });

  it("refuses option-like revisions and names an unknown one", async () => {
    await expect(repoRev(repo.dir, "--output=/tmp/x")).rejects.toMatchObject({
      code: "INPUT_INVALID",
    });
    await expect(repoRev(repo.dir, "")).rejects.toMatchObject({ code: "INPUT_INVALID" });
    await expect(repoRev(repo.dir, "nope")).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining("“nope” is not a commit in"),
    });
  });

  it("lists history with refs and parent counts", async () => {
    const log = await repoLog(repo.dir);
    expect(log[0]).toMatchObject({
      sha: merge,
      short: merge.slice(0, 7),
      subject: "Merge side",
      author: "Ada Lovelace",
      parents: 2,
    });
    expect(log[0]!.refs).toEqual(expect.arrayContaining(["HEAD -> main", "tag: v1"]));
    expect(log.at(-1)).toMatchObject({ sha: first, parents: 0, refs: [] });
  });

  it("pages history and clamps the page size", async () => {
    const all = await repoLog(repo.dir, "HEAD", 200);
    expect(all).toHaveLength(4);
    expect(await repoLog(repo.dir, "HEAD", 0)).toHaveLength(1);
    expect(await repoLog(repo.dir, "HEAD", -5)).toHaveLength(1);
    expect((await repoLog(repo.dir, "HEAD", 2, 1)).map((c) => c.sha)).toEqual(
      all.slice(1, 3).map((c) => c.sha),
    );
    expect(await repoLog(repo.dir, "HEAD", 10, -3)).toHaveLength(4);
    expect(await repoLog(repo.dir, "HEAD", 10, 99)).toEqual([]);
  });

  it("reads a revision named like a file in the repository as a revision", async () => {
    // "a.txt" is a file at HEAD; with the `--` separator git never reads it as a path
    await expect(repoLog(repo.dir, "a.txt")).rejects.toMatchObject({ code: "SOURCE_NOT_FOUND" });
  });

  it("refuses option-like revisions and says when a revision has no history", async () => {
    await expect(repoLog(repo.dir, "--all")).rejects.toMatchObject({ code: "INPUT_INVALID" });
    await expect(repoLog(repo.dir, "no-such-branch")).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: "No history for no-such-branch",
    });
  });
});
