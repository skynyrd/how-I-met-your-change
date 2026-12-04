import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FixtureRepo } from "@himyc/fixtures";
import { isEngineError } from "@himyc/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  type FetchLike,
  GitHubApi,
  GitHubSource,
  issueRefs,
  LocalGitSource,
  locateChange,
  parseInput,
  pollDeviceFlow,
  redact,
  startDeviceFlow,
  TokenChain,
} from "../src";

describe("parseInput", () => {
  const cwd = process.cwd();
  it.each([
    ["https://github.com/o/r/pull/12", { kind: "github-pr", owner: "o", repo: "r", number: 12 }],
    ["https://github.com/o/r/pull/12/files", { kind: "github-pr", number: 12 }],
    ["https://github.com/o/r/pull/12/commits/abc1234", { kind: "github-commit", sha: "abc1234" }],
    [
      "https://github.com/o/r/commit/0123456789abcdef",
      { kind: "github-commit", sha: "0123456789abcdef" },
    ],
    [
      "https://github.com/o/r/compare/main...feat/x",
      { kind: "github-compare", base: "main", head: "feat/x" },
    ],
    ["https://github.com/o/r.git/pull/3?diff=split#x", { kind: "github-pr", repo: "r", number: 3 }],
    ["o/r#45", { kind: "github-pr", owner: "o", repo: "r", number: 45 }],
    ["o/r@abcdef1", { kind: "github-commit", sha: "abcdef1" }],
    [".", { kind: "local-commit", repoPath: cwd, rev: "HEAD" }],
    ["HEAD~1", { kind: "local-commit", repoPath: cwd, rev: "HEAD~1" }],
    ["main..feature", { kind: "local-range", base: "main", head: "feature" }],
    ["main...feature", { kind: "local-range", base: "main", head: "feature", mergeBase: true }],
    [". HEAD~2..HEAD", { kind: "local-range", repoPath: cwd, base: "HEAD~2", head: "HEAD" }],
  ])("%s", (input, expected) => {
    expect(parseInput(input, cwd)).toMatchObject(expected);
  });

  it.each([
    "",
    "https://gitlab.com/o/r/-/merge_requests/1",
    "https://github.com/o/r/issues/1",
    "what is this?",
  ])("rejects %j with examples", (input) => {
    try {
      parseInput(input, cwd);
      expect.unreachable();
    } catch (e) {
      expect(isEngineError(e, "INPUT_INVALID")).toBe(true);
      expect((e as { hint: string }).hint).toContain("github.com/owner/repo/pull/123");
    }
  });
});

describe("LocalGitSource", () => {
  let repo: FixtureRepo;
  let first: string;
  let second: string;
  const src = new LocalGitSource();

  beforeAll(() => {
    repo = new FixtureRepo();
    first = repo.commit("Initial import", {
      "README.md": "# Demo\n\nA demo repo.\n",
      "package.json": '{ "name": "demo" }\n',
      "src/a.ts": "export const a = 1;\n",
    });
    second = repo.commit("Make a configurable\n\nCloses #4: a was hard-coded.", {
      "src/a.ts": "export const a = Number(process.env.A ?? 1);\n",
    });
    repo.git("checkout", "-q", "-b", "feature");
    repo.commit("Feature 1", { "src/b.ts": "export const b = 2;\n" });
    repo.commit("Feature 2", { "src/b.ts": "export const b = 3;\n" });
    repo.git("checkout", "-q", "main");
    repo.commit("Main moves on", { "src/c.ts": "export const c = 1;\n" });
  });
  afterAll(() => repo.dispose());

  it("explains a single commit against its parent", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: second });
    expect(raw.meta.title).toBe("Make a configurable");
    expect(raw.meta.description).toBe("Closes #4: a was hard-coded.");
    expect(raw.meta.baseSha).toBe(first);
    expect(raw.meta.commits).toHaveLength(1);
    expect(raw.meta.authors).toEqual([{ name: "Ada Lovelace", email: "ada@example.com" }]);
    expect(raw.unifiedDiff).toContain("+export const a = Number(process.env.A ?? 1);");
    expect(raw.warnings).toEqual([]);
  });

  it("writes a UTC commit date with Z, whichever git version is installed", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: second });
    expect(raw.meta.commits[0]!.date).toMatch(/^2026-01-01T00:00:\d\dZ$/);
  });

  it("handles the root commit", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: first });
    expect(raw.unifiedDiff).toContain("new file mode");
    expect(await raw.files.read("README.md", "old")).toBeNull();
  });

  it("treats a branch name as the branch's work since its merge base", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: "feature" });
    expect(raw.source).toMatchObject({
      kind: "local-range",
      base: "main",
      head: "feature",
      mergeBase: true,
    });
    expect(raw.meta.commits.map((c) => c.subject)).toEqual(["Feature 1", "Feature 2"]);
    expect(raw.unifiedDiff).not.toContain("src/c.ts");
  });

  it("supports two-dot and three-dot ranges", async () => {
    const two = await src.resolve({
      kind: "local-range",
      repoPath: repo.dir,
      base: "feature",
      head: "main",
    });
    expect(two.unifiedDiff).toContain("src/b.ts"); // b.ts exists on feature but not on main
    const three = await src.resolve({
      kind: "local-range",
      repoPath: repo.dir,
      base: "feature",
      head: "main",
      mergeBase: true,
    });
    expect(three.unifiedDiff).not.toContain("src/b.ts");
    expect(three.meta.mergeBaseSha).toBe(second);
  });

  it("warns on merge commits", async () => {
    const m = new FixtureRepo();
    m.commit("base", { "x.txt": "1\n" });
    m.git("checkout", "-q", "-b", "side");
    m.commit("side", { "y.txt": "1\n" });
    m.git("checkout", "-q", "main");
    m.commit("main", { "z.txt": "1\n" });
    m.git("merge", "-q", "--no-ff", "-m", "Merge side", "side");
    const raw = await src.resolve({ kind: "local-commit", repoPath: m.dir, rev: "HEAD" });
    expect(raw.warnings.map((w) => w.code)).toEqual(["MERGE_COMMIT"]);
    expect(raw.unifiedDiff).toContain("y.txt");
    m.dispose();
  });

  it("exposes files, listings and grep at both sides", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: second });
    expect(await raw.files.read("src/a.ts", "old")).toBe("export const a = 1;\n");
    expect(await raw.files.read("src/a.ts", "new")).toContain("process.env.A");
    expect(await raw.files.read("nope.ts", "new")).toBeNull();
    expect(await raw.files.list("new")).toEqual(["README.md", "package.json", "src"]);
    expect(await raw.files.list("new", "src")).toEqual(["src/a.ts"]);
    expect(await raw.files.grep("process\\.env", "new")).toEqual([
      { path: "src/a.ts", line: 1, text: "export const a = Number(process.env.A ?? 1);" },
    ]);
    expect(await raw.files.grep("process.env", "old", { fixed: true })).toEqual([]);
  });

  it("collects repository context", async () => {
    const raw = await src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: second });
    expect(raw.repoContext.readme?.text).toContain("A demo repo.");
    expect(raw.repoContext.manifests.map((m) => m.path)).toEqual(["package.json"]);
    expect(raw.repoContext.topLevelTree).toContain("src/a.ts");
  });

  it("fails clearly outside a repository and for unknown revisions", async () => {
    const dir = mkdtempSync(join(tmpdir(), "himyc-norepo-"));
    await expect(
      src.resolve({ kind: "local-commit", repoPath: dir, rev: "HEAD" }),
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
    });
    rmSync(dir, { recursive: true });
    await expect(
      src.resolve({ kind: "local-commit", repoPath: repo.dir, rev: "nope" }),
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
    });
  });
});

/** Minimal fake of the GitHub REST API. */
function fakeGitHub(routes: Record<string, unknown>, calls: string[] = []): FetchLike {
  return async (url, init) => {
    const path = url.replace("https://api.github.com", "");
    calls.push(
      `${init?.headers && "Authorization" in (init.headers as object) ? "auth " : ""}${path}`,
    );
    if (path in routes) return new Response(JSON.stringify(routes[path]), { status: 200 });
    return new Response("{}", { status: 404 });
  };
}

describe("GitHubSource (against a local fixture remote)", () => {
  let remote: FixtureRepo;
  let cache: string;
  let base: string;
  let prHead: string;

  beforeAll(() => {
    remote = new FixtureRepo();
    base = remote.commit("base", { "src/pay.ts": "export function pay() {}\n" });
    remote.git("checkout", "-q", "-b", "feat");
    prHead = remote.commit("Add retries", { "src/pay.ts": "export function pay() { retry(); }\n" });
    remote.git("checkout", "-q", "main");
    remote.commit("unrelated", { "docs.md": "x\n" });
    remote.git("update-ref", "refs/pull/7/head", prHead);
    cache = mkdtempSync(join(tmpdir(), "himyc-cache-"));
  });
  afterAll(() => {
    remote.dispose();
    rmSync(cache, { recursive: true, force: true });
  });

  const routes = () => ({
    "/repos/o/r/pulls/7": {
      number: 7,
      title: "Retry payments",
      body: "Payments failed on timeouts. Fixes #3.",
      html_url: "https://github.com/o/r/pull/7",
      user: { login: "ada" },
      labels: [{ name: "payments" }],
      created_at: "2026-01-01T00:00:00Z",
      merged_at: null,
      state: "open",
      base: { sha: remote.git("rev-parse", "main").trim(), ref: "main" },
      head: { sha: prHead, ref: "feat" },
    },
    "/repos/o/r/issues/3": {
      number: 3,
      title: "Timeouts fail checkout",
      body: "Customers see errors.",
      html_url: "https://github.com/o/r/issues/3",
      state: "closed",
    },
    [`/repos/o/r/commits/${prHead}`]: {
      sha: prHead,
      html_url: `https://github.com/o/r/commit/${prHead}`,
      parents: [{ sha: base }],
      commit: {
        message: "Add retries\n\nSee #3",
        author: { name: "Ada", email: "a@x", date: "2026-01-01T00:00:00Z" },
      },
      author: { login: "ada" },
    },
  });

  const make = (calls: string[] = []) => {
    const auth = new TokenChain({ env: {}, ghCli: async () => null });
    return new GitHubSource({
      cacheDir: cache,
      auth,
      api: new GitHubApi(auth, { fetch: fakeGitHub(routes(), calls) }),
      remoteUrl: () => remote.dir,
    });
  };

  it("resolves a pull request: metadata from the API, code from a cached clone", async () => {
    const calls: string[] = [];
    const raw = await make(calls).resolve({
      kind: "github-pr",
      host: "github.com",
      owner: "o",
      repo: "r",
      number: 7,
    });
    expect(raw.meta.title).toBe("Retry payments");
    expect(raw.meta.linkedIssues).toMatchObject([{ ref: "#3", title: "Timeouts fail checkout" }]);
    expect(raw.meta.mergeBaseSha).toBe(base);
    expect(raw.meta.commits.map((c) => c.subject)).toEqual(["Add retries"]);
    expect(raw.unifiedDiff).toContain("retry();");
    expect(raw.unifiedDiff).not.toContain("docs.md");
    expect(await raw.files.read("src/pay.ts", "new")).toContain("retry");
    // (the repository's size is asked before the first clone; no answer means clone)
    expect(calls).toEqual(["/repos/o/r/pulls/7", "/repos/o/r/issues/3", "/repos/o/r"]);
  });

  it("reuses the clone and resolves a commit", async () => {
    const raw = await make().resolve({
      kind: "github-commit",
      host: "github.com",
      owner: "o",
      repo: "r",
      sha: prHead,
    });
    expect(raw.meta.title).toBe("Add retries");
    expect(raw.meta.description).toBe("See #3");
    expect(raw.meta.baseSha).toBe(base);
  });

  it("resolves a compare range by branch names", async () => {
    const raw = await make().resolve({
      kind: "github-compare",
      host: "github.com",
      owner: "o",
      repo: "r",
      base: "main",
      head: "feat",
    });
    expect(raw.meta.mergeBaseSha).toBe(base);
    expect(raw.unifiedDiff).toContain("retry();");
  });

  it("maps a missing private repo to a helpful error", async () => {
    await expect(
      make().resolve({
        kind: "github-pr",
        host: "github.com",
        owner: "o",
        repo: "secret",
        number: 1,
      }),
    ).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      hint: expect.stringContaining("connect your GitHub"),
    });
  });
});

describe("GitHub API helpers", () => {
  it("maps rate limits", async () => {
    const api = new GitHubApi(new TokenChain({ env: {}, ghCli: async () => null }), {
      fetch: async () =>
        new Response("{}", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1" },
        }),
    });
    await expect(api.pull("o", "r", 1)).rejects.toMatchObject({ code: "GITHUB_RATE_LIMITED" });
  });

  it("finds same-repo issue references only", () => {
    expect(
      issueRefs("Fixes #12, see GH-13 and https://github.com/o/r/issues/14 (#7 self)", "o", "r", 7),
    ).toEqual([12, 13, 14]);
    expect(issueRefs("see https://github.com/other/r/issues/9 and v1.2#3", "o", "r")).toEqual([]);
  });

  it("follows the token discovery order", async () => {
    expect(
      await new TokenChain({ stored: async () => "s", env: { GITHUB_TOKEN: "e" } }).getToken(),
    ).toEqual({
      token: "s",
      source: "connected-account",
    });
    expect(
      await new TokenChain({ env: { GH_TOKEN: "g" }, ghCli: async () => "c" }).getToken(),
    ).toEqual({
      token: "g",
      source: "env:GH_TOKEN",
    });
    expect(await new TokenChain({ env: {}, ghCli: async () => "c" }).getToken()).toEqual({
      token: "c",
      source: "gh-cli",
    });
    expect(await new TokenChain({ env: {}, ghCli: async () => null }).getToken()).toBeNull();
  });

  it("redacts credentials", () => {
    expect(redact("Authorization: Basic eHl6OmFiYw==")).toBe("Authorization: Basic ***");
    expect(redact("https://user:ghp_abcdefghijklmnopqrstuvwxyz0123@github.com/x")).toBe(
      "https://***@github.com/x",
    );
    expect(redact("token github_pat_ABCDEFGHIJKLMNOPQRSTUV_123")).toBe("token ***");
  });
});

describe("device flow", () => {
  it("polls through pending and slow_down to a token", async () => {
    const replies = [
      { error: "authorization_pending" },
      { error: "slow_down", interval: 10 },
      { access_token: "ghu_x", token_type: "bearer", scope: "" },
    ];
    const waits: number[] = [];
    const fetch: FetchLike = async (url) => {
      if (url.endsWith("/login/device/code"))
        return Response.json({
          device_code: "dc",
          user_code: "ABCD-1234",
          verification_uri: "https://github.com/login/device",
          expires_in: 900,
          interval: 5,
        });
      return Response.json(replies.shift());
    };
    const code = await startDeviceFlow("client", { fetch });
    expect(code.userCode).toBe("ABCD-1234");
    const token = await pollDeviceFlow("client", code, {
      fetch,
      sleep: async (ms) => void waits.push(ms),
    });
    expect(token.accessToken).toBe("ghu_x");
    expect(waits).toEqual([5000, 5000, 10000]);
  });

  it("reports denial", async () => {
    const fetch: FetchLike = async () => Response.json({ error: "access_denied" });
    await expect(
      pollDeviceFlow(
        "c",
        { deviceCode: "d", userCode: "u", verificationUri: "v", expiresIn: 60, interval: 1 },
        { fetch, sleep: async () => {} },
      ),
    ).rejects.toMatchObject({ code: "SOURCE_AUTH_REQUIRED" });
  });
});

describe("a repository above the clone limit", () => {
  let remote: FixtureRepo;
  let base: string;
  let prHead: string;
  let cache: string;
  const pr = { kind: "github-pr", host: "github.com", owner: "o", repo: "r", number: 7 } as const;

  beforeAll(() => {
    remote = new FixtureRepo();
    base = remote.commit("base", { "a.ts": "export const a = 1;\n" });
    remote.git("checkout", "-q", "-b", "feat");
    prHead = remote.commit("Add b", { "b.ts": "export const b = 2;\n" });
    remote.git("checkout", "-q", "main");
    remote.git("update-ref", "refs/pull/7/head", prHead);
    cache = mkdtempSync(join(tmpdir(), "himyc-big-"));
  });
  afterAll(() => {
    remote.dispose();
    rmSync(cache, { recursive: true, force: true });
  });

  const routes = (sizeKb: number) => ({
    "/repos/o/r": { size: sizeKb, default_branch: "main" },
    "/repos/o/r/pulls/7": {
      number: 7,
      title: "Add b",
      body: null,
      html_url: "https://github.com/o/r/pull/7",
      user: { login: "ada" },
      labels: [],
      created_at: "2026-01-01T00:00:00Z",
      merged_at: null,
      state: "open",
      base: { sha: base, ref: "main" },
      head: { sha: prHead, ref: "feat" },
      commits: 1,
    },
  });
  const auth = new TokenChain({ env: {}, ghCli: async () => null });
  const api = (sizeKb: number) => new GitHubApi(auth, { fetch: fakeGitHub(routes(sizeKb)) });
  const source = (sizeKb: number) =>
    new GitHubSource({ cacheDir: cache, auth, api: api(sizeKb), remoteUrl: () => remote.dir });

  it("stops before the clone, with the size", async () => {
    const err = await source(2 * 1024 * 1024)
      .resolve(pr)
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "REPO_TOO_LARGE",
      message: expect.stringContaining("2.0 GB"),
      details: { owner: "o", repo: "r", sizeKb: 2 * 1024 * 1024 },
    });
    expect(existsSync(join(cache, "github.com", "o", "r.git"))).toBe(false);
  });

  it("clones a repository at the limit, or above it when asked to", async () => {
    await expect(source(1024 * 1024).resolve(pr)).resolves.toMatchObject({
      meta: { mergeBaseSha: base },
    });
    rmSync(join(cache, "github.com"), { recursive: true, force: true });
    await expect(
      source(5 * 1024 * 1024).resolve(pr, { allowLargeClone: true }),
    ).resolves.toMatchObject({ meta: { mergeBaseSha: base } });
  });

  it("does not ask again for a repository that is cloned already", async () => {
    await expect(source(9 * 1024 * 1024).resolve(pr)).resolves.toBeDefined();
  });

  describe("locateChange", () => {
    it("finds a pull request in a local copy by its commit ids", async () => {
      const found = await locateChange(api(1), pr, remote.dir);
      expect(found.source).toMatchObject({
        kind: "local-range",
        base,
        head: prHead,
        enrichedFrom: { owner: "o", repo: "r", number: 7 },
      });
      expect(found).toMatchObject({ title: "Add b", commitCount: 1 });
      expect(found.commits).toMatchObject([{ sha: prHead, subject: "Add b" }]);
    });

    it("says what to fetch when the commit is not in the folder", async () => {
      const other = new FixtureRepo();
      other.commit("something else", { "z.ts": "z\n" });
      try {
        await expect(locateChange(api(1), pr, other.dir)).rejects.toMatchObject({
          code: "SOURCE_NOT_FOUND",
          hint: expect.stringContaining("git fetch origin pull/7/head"),
        });
      } finally {
        other.dispose();
      }
    });

    it("refuses a folder that is not a repository", async () => {
      const dir = mkdtempSync(join(tmpdir(), "himyc-plain-"));
      try {
        await expect(locateChange(api(1), pr, dir)).rejects.toMatchObject({
          code: "SOURCE_NOT_FOUND",
          message: expect.stringContaining("isn't a git repository"),
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  });
});
