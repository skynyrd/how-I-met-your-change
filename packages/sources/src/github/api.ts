import { EngineError } from "@himyc/schema";
import type { GitHubTokenProvider } from "./auth";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export interface PullInfo {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  user: { login: string } | null;
  labels: { name: string }[];
  created_at: string;
  merged_at: string | null;
  state: string;
  base: { sha: string; ref: string };
  head: { sha: string; ref: string };
  /** The commit a merged pull request became on its base branch. */
  merge_commit_sha?: string | null;
  /** How many commits the pull request has. */
  commits?: number;
}

export interface RepoInfo {
  /** The size of the whole repository on GitHub, in KB. */
  size: number;
  default_branch: string;
}

export interface CommitApiInfo {
  sha: string;
  html_url: string;
  parents: { sha: string }[];
  commit: { message: string; author: { name: string; email: string; date: string } | null };
  author: { login: string } | null;
}

export interface IssueInfo {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  state: string;
  pull_request?: unknown;
}

/** Thin GitHub REST client with typed error mapping (Epic 04). */
export class GitHubApi {
  private readonly fetch: FetchLike;
  private readonly baseUrl: string;

  constructor(
    private readonly auth: GitHubTokenProvider,
    opts: { fetch?: FetchLike; baseUrl?: string } = {},
  ) {
    this.fetch = opts.fetch ?? ((u, i) => globalThis.fetch(u, i));
    this.baseUrl = opts.baseUrl ?? "https://api.github.com";
  }

  async get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const token = await this.auth.getToken();
    const headers: Record<string, string> = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "how-i-met-your-change",
    };
    if (token) headers.Authorization = `Bearer ${token.token}`;
    let res: Response;
    try {
      res = await this.fetch(`${this.baseUrl}${path}`, { headers, signal });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw new EngineError("CANCELLED", "Cancelled");
      throw new EngineError("GITHUB_ERROR", `Could not reach GitHub: ${(e as Error).message}`, {
        hint: "Check your network connection.",
      });
    }
    if (res.ok) return (await res.json()) as T;
    await this.throwFor(res, path, !!token);
    throw new Error("unreachable");
  }

  private async throwFor(res: Response, path: string, authenticated: boolean): Promise<never> {
    const remaining = res.headers.get("x-ratelimit-remaining");
    if (
      (res.status === 403 || res.status === 429) &&
      (remaining === "0" || res.headers.has("retry-after"))
    ) {
      const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0) * 1000;
      throw new EngineError("GITHUB_RATE_LIMITED", "GitHub's rate limit was reached", {
        hint: authenticated
          ? `Try again ${reset ? `after ${new Date(reset).toLocaleTimeString()}` : "later"}.`
          : "Connect your GitHub account to get a much higher limit.",
        details: { resetAt: reset || undefined },
      });
    }
    if (res.status === 401)
      throw new EngineError("SOURCE_AUTH_REQUIRED", "GitHub rejected the token", {
        hint: "Reconnect your GitHub account.",
      });
    if (res.status === 404)
      throw new EngineError("SOURCE_NOT_FOUND", `GitHub couldn't find ${path}`, {
        hint: authenticated
          ? "Check the link. For private repositories, make sure the app is installed on the owner account."
          : "Check the link. If the repository is private, connect your GitHub account first.",
      });
    const text = await res.text().catch(() => "");
    throw new EngineError("GITHUB_ERROR", `GitHub returned ${res.status} for ${path}`, {
      details: { body: text.slice(0, 500) },
    });
  }

  repo(owner: string, repo: string, signal?: AbortSignal) {
    return this.get<RepoInfo>(`/repos/${owner}/${repo}`, signal);
  }
  pull(owner: string, repo: string, n: number, signal?: AbortSignal) {
    return this.get<PullInfo>(`/repos/${owner}/${repo}/pulls/${n}`, signal);
  }
  commit(owner: string, repo: string, sha: string, signal?: AbortSignal) {
    return this.get<CommitApiInfo>(`/repos/${owner}/${repo}/commits/${sha}`, signal);
  }
  issue(owner: string, repo: string, n: number, signal?: AbortSignal) {
    return this.get<IssueInfo>(`/repos/${owner}/${repo}/issues/${n}`, signal);
  }
  pullsForCommit(owner: string, repo: string, sha: string, signal?: AbortSignal) {
    return this.get<PullInfo[]>(`/repos/${owner}/${repo}/commits/${sha}/pulls`, signal);
  }
}

/**
 * Same-repo issue references in PR/commit text (A5): "#12", "fixes #12",
 * "GH-12", and https://github.com/<owner>/<repo>/issues/12.
 */
export function issueRefs(text: string, owner: string, repo: string, self?: number): number[] {
  const out = new Set<number>();
  for (const m of text.matchAll(/(?:^|[\s(,[])(?:GH-|#)(\d{1,7})\b/g)) out.add(Number(m[1]));
  const url = new RegExp(
    `github\\.com/${escapeRe(owner)}/${escapeRe(repo)}/(?:issues|pull)/(\\d+)`,
    "gi",
  );
  for (const m of text.matchAll(url)) out.add(Number(m[1]));
  if (self !== undefined) out.delete(self);
  return [...out].slice(0, 5);
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
