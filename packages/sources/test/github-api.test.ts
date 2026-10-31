import { describe, expect, it } from "vitest";
import { type FetchLike, GitHubApi, type GitHubTokenProvider, issueRefs } from "../src";

const noToken: GitHubTokenProvider = { getToken: async () => null };
const withToken: GitHubTokenProvider = {
  getToken: async () => ({ token: "ghs_t", source: "env:GITHUB_TOKEN" }),
};

function recording(reply: () => Response | Promise<Response>) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return reply();
  };
  return { calls, fetch };
}

const headersOf = (init?: RequestInit) => init?.headers as Record<string, string>;

describe("GitHubApi requests", () => {
  it("sends the bearer token and API version to the configured base URL", async () => {
    const { calls, fetch } = recording(() => Response.json({ number: 3 }));
    const api = new GitHubApi(withToken, { fetch, baseUrl: "https://ghe.example/api/v3" });
    expect(await api.pull("o", "r", 3)).toEqual({ number: 3 });
    expect(calls[0]!.url).toBe("https://ghe.example/api/v3/repos/o/r/pulls/3");
    expect(headersOf(calls[0]!.init)).toMatchObject({
      Authorization: "Bearer ghs_t",
      "X-GitHub-Api-Version": "2022-11-28",
      Accept: "application/vnd.github+json",
    });
  });

  it("sends no Authorization header without a token", async () => {
    const { calls, fetch } = recording(() => Response.json({}));
    await new GitHubApi(noToken, { fetch }).repo("o", "r");
    expect(calls[0]!.url).toBe("https://api.github.com/repos/o/r");
    expect(headersOf(calls[0]!.init)).not.toHaveProperty("Authorization");
  });

  it("passes the abort signal through", async () => {
    const { calls, fetch } = recording(() => Response.json([]));
    const ctl = new AbortController();
    await new GitHubApi(noToken, { fetch }).pullsForCommit("o", "r", "abc", ctl.signal);
    expect(calls[0]!.url).toBe("https://api.github.com/repos/o/r/commits/abc/pulls");
    expect(calls[0]!.init?.signal).toBe(ctl.signal);
  });

  it.each([
    ["commit", (a: GitHubApi) => a.commit("o", "r", "deadbee"), "/repos/o/r/commits/deadbee"],
    ["issue", (a: GitHubApi) => a.issue("o", "r", 9), "/repos/o/r/issues/9"],
  ])("builds the %s path", async (_n, call, path) => {
    const { calls, fetch } = recording(() => Response.json({}));
    await call(new GitHubApi(noToken, { fetch }));
    expect(calls[0]!.url).toBe(`https://api.github.com${path}`);
  });
});

describe("GitHubApi error mapping", () => {
  const api = (res: () => Response, auth = noToken) =>
    new GitHubApi(auth, { fetch: async () => res() });

  it("maps a network failure to GITHUB_ERROR with a network hint", async () => {
    const a = new GitHubApi(noToken, {
      fetch: async () => {
        throw new TypeError("getaddrinfo ENOTFOUND api.github.com");
      },
    });
    await expect(a.repo("o", "r")).rejects.toMatchObject({
      code: "GITHUB_ERROR",
      message: expect.stringContaining("ENOTFOUND"),
      hint: expect.stringContaining("network"),
    });
  });

  it("maps an aborted fetch to CANCELLED", async () => {
    const a = new GitHubApi(noToken, {
      fetch: async () => {
        throw new DOMException("The operation was aborted.", "AbortError");
      },
    });
    await expect(a.repo("o", "r")).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("maps 401 to SOURCE_AUTH_REQUIRED", async () => {
    await expect(
      api(() => new Response("", { status: 401 }), withToken).repo("o", "r"),
    ).rejects.toMatchObject({
      code: "SOURCE_AUTH_REQUIRED",
      hint: expect.stringContaining("Reconnect"),
    });
  });

  it("gives a different 404 hint with and without a token", async () => {
    const notFound = () => new Response("", { status: 404 });
    await expect(api(notFound).pull("o", "r", 1)).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      message: "GitHub couldn't find /repos/o/r/pulls/1",
      hint: expect.stringContaining("connect your GitHub account first"),
    });
    await expect(api(notFound, withToken).pull("o", "r", 1)).rejects.toMatchObject({
      code: "SOURCE_NOT_FOUND",
      hint: expect.stringContaining("app is installed"),
    });
  });

  it("treats 429 with Retry-After as a rate limit", async () => {
    await expect(
      api(() => new Response("", { status: 429, headers: { "retry-after": "30" } })).repo("o", "r"),
    ).rejects.toMatchObject({
      code: "GITHUB_RATE_LIMITED",
      hint: expect.stringContaining("Connect your GitHub account"),
      details: { resetAt: undefined },
    });
  });

  it("tells an authenticated user when the limit resets", async () => {
    const err = await api(
      () =>
        new Response("", {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1800000000" },
        }),
      withToken,
    )
      .repo("o", "r")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "GITHUB_RATE_LIMITED",
      hint: expect.stringMatching(/^Try again after /),
      details: { resetAt: 1_800_000_000_000 },
    });
  });

  it("does not call a plain 403 (no quota left signal) a rate limit", async () => {
    const body = "x".repeat(2000);
    const err = await api(
      () => new Response(body, { status: 403, headers: { "x-ratelimit-remaining": "42" } }),
    )
      .repo("o", "r")
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "GITHUB_ERROR",
      message: "GitHub returned 403 for /repos/o/r",
    });
    expect((err as { details: { body: string } }).details.body).toHaveLength(500);
  });

  it("maps 5xx to GITHUB_ERROR", async () => {
    await expect(
      api(() => new Response("upstream", { status: 502 })).repo("o", "r"),
    ).rejects.toMatchObject({ code: "GITHUB_ERROR", details: { body: "upstream" } });
  });
});

describe("issueRefs", () => {
  it("caps the result at five unique references", () => {
    expect(issueRefs("#1 #2 #2 #3 #4 #5 #6 #7", "o", "r")).toEqual([1, 2, 3, 4, 5]);
  });

  it("accepts pull URLs and matches the owner and repo case-insensitively", () => {
    expect(issueRefs("see https://github.com/O/R/pull/8", "o", "r")).toEqual([8]);
  });

  it("escapes regex characters in owner and repo names", () => {
    expect(issueRefs("https://github.com/aXb/r.js/issues/4", "a.b", "r.js")).toEqual([]);
    expect(issueRefs("https://github.com/a.b/r.js/issues/4", "a.b", "r.js")).toEqual([4]);
  });

  it("ignores hashes glued to words, such as anchors and versions", () => {
    expect(issueRefs("README#12 and abc#3", "o", "r")).toEqual([]);
    expect(issueRefs("(#5) [#6] ,#7", "o", "r")).toEqual([5, 6, 7]);
  });
});
