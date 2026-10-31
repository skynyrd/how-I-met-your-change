import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { FixtureRepo } from "@himyc/fixtures";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type CommitApiInfo, type GitHubApi, locateChange, type PullInfo } from "../src";

/** A GitHubApi stand-in: locateChange only reads pulls and commits. */
function fakeApi(data: { pulls?: Record<number, Partial<PullInfo>>; commits?: CommitApiInfo[] }) {
  return {
    pull: async (_o: string, _r: string, n: number) => {
      const p = data.pulls?.[n];
      if (!p) throw new Error(`no pull ${n}`);
      return p as PullInfo;
    },
    commit: async (_o: string, _r: string, sha: string) => {
      const c = data.commits?.find((x) => x.sha.startsWith(sha));
      if (!c) throw new Error(`no commit ${sha}`);
      return c;
    },
  } as unknown as GitHubApi;
}

const pr = (number: number) =>
  ({ kind: "github-pr", host: "github.com", owner: "o", repo: "r", number }) as const;

const pull = (over: Partial<PullInfo>): Partial<PullInfo> => ({
  title: "A pull request",
  merged_at: null,
  ...over,
});

const MISSING = "f".repeat(40);

describe("locateChange", () => {
  let repo: FixtureRepo;
  let base: string;
  let feats: string[];
  let squash: string;

  beforeAll(() => {
    repo = new FixtureRepo();
    base = repo.commit("base", { "a.ts": "a\n" });
    repo.git("checkout", "-q", "-b", "feat");
    feats = [1, 2, 3, 4, 5, 6, 7].map((i) => repo.commit(`Feature ${i}`, { "f.ts": `${i}\n` }));
    repo.git("checkout", "-q", "main");
    squash = repo.commit("Squashed feature (#9)\n\nLong body.", { "f.ts": "7\n" });
    // a branch that only exists as a remote-tracking ref
    repo.git("update-ref", "refs/remotes/origin/remote-only", feats[2]!);
  });
  afterAll(() => repo.dispose());

  it("refuses a folder that does not exist", async () => {
    await expect(
      locateChange(fakeApi({}), pr(1), join(repo.dir, "no-such-folder")),
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining("No folder"),
    });
  });

  it("uses the repository root when given a subfolder", async () => {
    const sub = join(repo.dir, "deep", "er");
    mkdirSync(sub, { recursive: true });
    const api = fakeApi({
      pulls: {
        1: pull({ head: { sha: feats[0]!, ref: "feat" }, base: { sha: base, ref: "main" } }),
      },
    });
    const found = await locateChange(api, pr(1), sub);
    expect(found.repoPath).toBe(repo.git("rev-parse", "--show-toplevel").trim());
    expect(found.source).toMatchObject({ kind: "local-range", repoPath: found.repoPath, base });
  });

  it("counts every commit but lists only the last five", async () => {
    const api = fakeApi({
      pulls: {
        2: pull({ head: { sha: feats[6]!, ref: "feat" }, base: { sha: base, ref: "main" } }),
      },
    });
    const found = await locateChange(api, pr(2), repo.dir);
    expect(found.commitCount).toBe(7);
    expect(found.commits.map((c) => c.subject)).toEqual([
      "Feature 3",
      "Feature 4",
      "Feature 5",
      "Feature 6",
      "Feature 7",
    ]);
    expect(found.commits[0]).toEqual({
      sha: feats[2],
      subject: "Feature 3",
      author: "Ada Lovelace",
    });
  });

  it("finds a merged pull request by its merge commit when the head is gone", async () => {
    const api = fakeApi({
      pulls: {
        9: pull({
          title: "Squashed feature",
          merged_at: "2026-01-02T00:00:00Z",
          merge_commit_sha: squash,
          head: { sha: MISSING, ref: "feat" },
          base: { sha: base, ref: "main" },
        }),
      },
    });
    const found = await locateChange(api, pr(9), repo.dir);
    expect(found.source).toEqual({
      kind: "local-commit",
      repoPath: found.repoPath,
      rev: squash,
      enrichedFrom: { host: "github.com", owner: "o", repo: "r", number: 9 },
    });
    expect(found).toMatchObject({ title: "Squashed feature", commitCount: 1 });
  });

  it("does not use the merge commit of an unmerged pull request", async () => {
    const api = fakeApi({
      pulls: {
        10: pull({
          merged_at: null,
          merge_commit_sha: squash, // GitHub fills this with a test merge for open PRs
          head: { sha: MISSING, ref: "feat" },
          base: { sha: base, ref: "main" },
        }),
      },
    });
    await expect(locateChange(api, pr(10), repo.dir)).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining(`commit ${MISSING.slice(0, 7)}`),
      hint: expect.stringContaining("git fetch origin pull/10/head"),
    });
  });

  it("walks back by the commit count when the base commit is missing", async () => {
    const api = fakeApi({
      pulls: {
        11: pull({
          head: { sha: feats[6]!, ref: "feat" },
          base: { sha: MISSING, ref: "main" },
          commits: 3,
        }),
      },
    });
    const found = await locateChange(api, pr(11), repo.dir);
    expect(found.source).toMatchObject({ kind: "local-range", base: feats[3], head: feats[6] });
    expect(found.commitCount).toBe(3);
  });

  it("asks for a fetch when neither the base nor enough history is there", async () => {
    const api = fakeApi({
      pulls: {
        12: pull({
          head: { sha: feats[1]!, ref: "feat" },
          base: { sha: MISSING, ref: "main" },
          commits: 50,
        }),
      },
    });
    await expect(locateChange(api, pr(12), repo.dir)).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining(`commit ${MISSING.slice(0, 7)}`),
      hint: expect.stringMatching(/copy of o\/r.*`git fetch origin`/),
    });
  });

  it("finds a commit and titles it with the first line of its message", async () => {
    const api = fakeApi({
      commits: [
        {
          sha: squash,
          html_url: "",
          parents: [],
          commit: { message: "Squashed feature (#9)\n\nLong body.", author: null },
          author: null,
        },
      ],
    });
    const found = await locateChange(
      api,
      { kind: "github-commit", host: "github.com", owner: "o", repo: "r", sha: squash.slice(0, 7) },
      repo.dir,
    );
    expect(found.source).toEqual({ kind: "local-commit", repoPath: found.repoPath, rev: squash });
    expect(found.title).toBe("Squashed feature (#9)");
  });

  it("asks for a fetch when the commit is missing", async () => {
    const api = fakeApi({
      commits: [
        {
          sha: MISSING,
          html_url: "",
          parents: [],
          commit: { message: "x", author: null },
          author: null,
        },
      ],
    });
    await expect(
      locateChange(
        api,
        { kind: "github-commit", host: "github.com", owner: "o", repo: "r", sha: MISSING },
        repo.dir,
      ),
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining("fffffff"),
    });
  });

  it("finds a compare range by branch names, falling back to origin/ refs", async () => {
    const found = await locateChange(
      fakeApi({}),
      {
        kind: "github-compare",
        host: "github.com",
        owner: "o",
        repo: "r",
        base: "main",
        head: "remote-only",
      },
      repo.dir,
    );
    expect(found.title).toBe("main...remote-only");
    expect(found.source).toEqual({
      kind: "local-range",
      repoPath: found.repoPath,
      base,
      head: feats[2],
    });
    expect(found.commitCount).toBe(3);
  });

  it("names the missing side of a compare range", async () => {
    const compare = (b: string, h: string) =>
      locateChange(
        fakeApi({}),
        { kind: "github-compare", host: "github.com", owner: "o", repo: "r", base: b, head: h },
        repo.dir,
      );
    await expect(compare("main", "nope")).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: expect.stringContaining("“nope”"),
    });
    await expect(compare("gone", "feat")).rejects.toMatchObject({
      message: expect.stringContaining("“gone”"),
    });
  });
});
