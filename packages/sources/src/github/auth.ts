import { spawn } from "node:child_process";

export interface GitHubToken {
  token: string;
  /** Where it came from, shown in Settings and `himyc doctor`. */
  source: "connected-account" | "env:GITHUB_TOKEN" | "env:GH_TOKEN" | "gh-cli";
}

export interface GitHubTokenProvider {
  getToken(): Promise<GitHubToken | null>;
}

/**
 * Token discovery order: connected account (device flow, from the secrets
 * store), then GITHUB_TOKEN / GH_TOKEN, then `gh auth token`, else none.
 */
export class TokenChain implements GitHubTokenProvider {
  private cached: GitHubToken | null | undefined;

  constructor(
    private readonly opts: {
      stored?: () => Promise<string | null>;
      env?: NodeJS.ProcessEnv;
      ghCli?: () => Promise<string | null>;
    } = {},
  ) {}

  async getToken(): Promise<GitHubToken | null> {
    if (this.cached === undefined) this.cached = await this.discover();
    return this.cached;
  }

  private async discover(): Promise<GitHubToken | null> {
    const env = this.opts.env ?? process.env;
    const stored = await this.opts.stored?.().catch(() => null);
    if (stored) return { token: stored, source: "connected-account" };
    if (env.GITHUB_TOKEN) return { token: env.GITHUB_TOKEN, source: "env:GITHUB_TOKEN" };
    if (env.GH_TOKEN) return { token: env.GH_TOKEN, source: "env:GH_TOKEN" };
    const gh = await (this.opts.ghCli ?? ghAuthToken)().catch(() => null);
    if (gh) return { token: gh, source: "gh-cli" };
    return null;
  }

  /** Forget the cached token (after connect/disconnect). */
  reset() {
    this.cached = undefined;
  }
}

/** `gh auth token`, if the GitHub CLI is installed and logged in. */
export function ghAuthToken(): Promise<string | null> {
  return new Promise((resolve) => {
    const child = spawn("gh", ["auth", "token", "--hostname", "github.com"], {
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    });
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
    });
    child.on("error", () => resolve(null));
    child.on("close", (code) => resolve(code === 0 && out.trim() ? out.trim() : null));
    setTimeout(() => {
      child.kill();
      resolve(null);
    }, 5000).unref();
  });
}

/** git HTTPS auth header for a GitHub token (sent per command, never stored). */
export function gitAuthHeader(token: string): string {
  return `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
}
