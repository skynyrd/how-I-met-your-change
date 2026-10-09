import { existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type ChangeMeta, EngineError, type LinkedIssue, type SourceRef } from "@himyc/schema";
import { GitRunner } from "../git";
import { GitRepo } from "../repo";
import type { ChangeSource, RawChange, ResolveOptions } from "../types";
import { GitHubApi, issueRefs } from "./api";
import { type GitHubTokenProvider, gitAuthHeader } from "./auth";

const isSha = (s: string) => /^[0-9a-f]{7,40}$/i.test(s);

type GitHubRef = Extract<SourceRef, { kind: "github-pr" | "github-commit" | "github-compare" }>;

export interface GitHubSourceOptions {
  /** Directory holding cached blobless clones (Epic 02 data dir `repos/`). */
  cacheDir: string;
  auth: GitHubTokenProvider;
  api?: GitHubApi;
  git?: GitRunner;
  /** Override the clone URL (tests point this at a local fixture repo). */
  remoteUrl?: (owner: string, repo: string) => string;
  /** A repository above this many KB (as GitHub reports it) is not cloned unasked. Default 1 GB. */
  maxCloneKb?: number;
}

/** 1 GB, in the KB GitHub reports a repository's size in. */
export const DEFAULT_MAX_CLONE_KB = 1024 * 1024;

const formatSize = (kb: number) =>
  kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`;

/**
 * GitHub source (D4.1–D4.8): metadata from the REST API, code from a cached
 * blobless bare clone. Tokens are passed per git command, never stored.
 */
export class GitHubSource implements ChangeSource {
  private readonly api: GitHubApi;
  private readonly git: GitRunner;

  constructor(private readonly opts: GitHubSourceOptions) {
    this.api = opts.api ?? new GitHubApi(opts.auth);
    this.git = opts.git ?? new GitRunner();
  }

  async resolve(ref: SourceRef, ro: ResolveOptions = {}): Promise<RawChange> {
    if (ref.kind !== "github-pr" && ref.kind !== "github-commit" && ref.kind !== "github-compare")
      throw new Error(`GitHubSource cannot resolve ${ref.kind}`);
    const { owner, repo: name } = ref;
    ro.onProgress?.({ phase: "metadata" });
    const meta = await this.metadata(ref, ro.signal);

    const token = await this.opts.auth.getToken();
    const authHeader = token ? gitAuthHeader(token.token) : undefined;
    await this.checkSize(owner, name, ro);
    const repo = await this.ensureClone(owner, name, authHeader, ro);

    ro.onProgress?.({ phase: "fetching" });
    const refspecs: string[] = [];
    if (ref.kind === "github-pr")
      refspecs.push(`+refs/pull/${ref.number}/head:refs/himyc/pull/${ref.number}`);
    if (ref.kind === "github-compare") {
      for (const name of [ref.base, ref.head])
        refspecs.push(isSha(name) ? name : `+refs/heads/${name}:refs/remotes/origin/${name}`);
    } else {
      for (const w of [meta.baseSha, meta.headSha])
        if (w && !(await repo.revParse(w))) refspecs.push(w);
    }
    if (refspecs.length)
      await repo.run(
        ["fetch", "--quiet", "--no-tags", "--filter=blob:none", "origin", ...refspecs],
        {
          authHeader,
          timeoutMs: 600_000,
        },
      );

    const warnings: RawChange["warnings"] = [];
    let base: string;
    let head: string;
    if (ref.kind === "github-pr") {
      head = await repo.mustRevParse(meta.headSha);
      base = await repo.mergeBase(await repo.mustRevParse(meta.baseSha), head);
      meta.mergeBaseSha = base;
    } else if (ref.kind === "github-commit") {
      head = await repo.mustRevParse(ref.sha);
      if ((await repo.parentCount(head)) > 1)
        warnings.push({
          code: "MERGE_COMMIT",
          message: "This is a merge commit; it is explained against its first parent.",
        });
      base = await repo.firstParent(head);
    } else {
      const tip = (n: string) => (isSha(n) ? n : `refs/remotes/origin/${n}`);
      head = await repo.mustRevParse(tip(ref.head));
      base = await repo.mergeBase(await repo.mustRevParse(tip(ref.base)), head);
      meta.mergeBaseSha = base;
    }
    meta.baseSha = base;
    meta.headSha = head;

    ro.onProgress?.({ phase: "diffing" });
    const unifiedDiff = await repo.diff(base, head);
    if (!unifiedDiff.trim())
      throw new EngineError("CHANGE_EMPTY", "This change has no differences to explain");
    meta.commits = await repo.log(base, head);
    if (meta.authors.length === 0)
      meta.authors = meta.commits
        .map((c) => c.author)
        .filter((a, i, all) => all.findIndex((b) => b.name === a.name) === i);

    ro.onProgress?.({ phase: "context" });
    return {
      source: ref,
      meta,
      unifiedDiff,
      files: repo.accessor(base, head),
      repoContext: await repo.repoContext(head),
      warnings,
    };
  }

  private async metadata(ref: GitHubRef, signal?: AbortSignal): Promise<ChangeMeta> {
    const { owner, repo } = ref;
    if (ref.kind === "github-pr") {
      const pr = await this.api.pull(owner, repo, ref.number, signal);
      const meta: ChangeMeta = {
        title: pr.title,
        authors: pr.user ? [{ name: pr.user.login, login: pr.user.login }] : [],
        createdAt: pr.created_at,
        baseSha: pr.base.sha,
        headSha: pr.head.sha,
        commits: [],
        linkedIssues: await this.linkedIssues(owner, repo, pr.body ?? "", ref.number, signal),
        labels: pr.labels.map((l) => l.name),
        url: pr.html_url,
      };
      if (pr.body) meta.description = pr.body;
      if (pr.merged_at) meta.mergedAt = pr.merged_at;
      return meta;
    }
    if (ref.kind === "github-commit") {
      const c = await this.api.commit(owner, repo, ref.sha, signal);
      const [subject, ...rest] = c.commit.message.split("\n");
      const meta: ChangeMeta = {
        title: subject ?? c.sha,
        authors: c.commit.author
          ? [{ name: c.commit.author.name, ...(c.author ? { login: c.author.login } : {}) }]
          : [],
        baseSha: c.parents[0]?.sha ?? "",
        headSha: c.sha,
        commits: [],
        linkedIssues: await this.linkedIssues(owner, repo, c.commit.message, undefined, signal),
        url: c.html_url,
      };
      const body = rest.join("\n").trim();
      if (body) meta.description = body;
      if (c.commit.author?.date) meta.createdAt = c.commit.author.date;
      return meta;
    }
    return {
      title: `${ref.base}...${ref.head}`,
      authors: [],
      baseSha: "",
      headSha: "",
      commits: [],
      linkedIssues: [],
      url: `https://github.com/${owner}/${repo}/compare/${ref.base}...${ref.head}`,
    };
  }

  private async linkedIssues(
    owner: string,
    repo: string,
    text: string,
    self: number | undefined,
    signal?: AbortSignal,
  ) {
    const out: LinkedIssue[] = [];
    for (const n of issueRefs(text, owner, repo, self)) {
      try {
        const i = await this.api.issue(owner, repo, n, signal);
        const issue: LinkedIssue = {
          ref: `#${n}`,
          title: i.title,
          url: i.html_url,
          state: i.state,
        };
        if (i.body) issue.body = i.body.slice(0, 4000);
        out.push(issue);
      } catch {
        // a dangling or inaccessible reference is not fatal
      }
    }
    return out;
  }

  /**
   * A repository that is not cloned yet and is bigger than the limit stops the
   * run before the clone, so the user can choose (REPO_TOO_LARGE). The size is
   * a hint: when GitHub does not answer, the clone goes ahead.
   */
  private async checkSize(owner: string, name: string, ro: ResolveOptions) {
    if (ro.allowLargeClone) return;
    if (existsSync(join(this.opts.cacheDir, "github.com", owner, `${name}.git`, "HEAD"))) return;
    const limit = this.opts.maxCloneKb ?? DEFAULT_MAX_CLONE_KB;
    const info = await this.api.repo(owner, name, ro.signal).catch((e: unknown) => {
      if (e instanceof EngineError && e.code === "CANCELLED") throw e;
      return null;
    });
    if (!info || info.size <= limit) return;
    throw new EngineError(
      "REPO_TOO_LARGE",
      `${owner}/${name} is ${formatSize(info.size)} on GitHub. Cloning it can take a long time and a lot of disk space.`,
      {
        hint: "Clone it anyway, or point to a copy you already have on this computer.",
        details: { owner, repo: name, sizeKb: info.size, limitKb: limit },
      },
    );
  }

  private async ensureClone(
    owner: string,
    name: string,
    authHeader: string | undefined,
    ro: ResolveOptions,
  ) {
    const dir = join(this.opts.cacheDir, "github.com", owner, `${name}.git`);
    const repo = new GitRepo(dir, this.git, ro.signal);
    if (existsSync(join(dir, "HEAD"))) return repo;
    mkdirSync(join(this.opts.cacheDir, "github.com", owner), { recursive: true });
    const url = this.opts.remoteUrl?.(owner, name) ?? `https://github.com/${owner}/${name}.git`;
    ro.onProgress?.({ phase: "cloning", detail: `${owner}/${name}` });
    const tmp = `${dir}.partial-${process.pid}`;
    try {
      await this.git.run(
        ["clone", "--bare", "--quiet", "--filter=blob:none", "--no-tags", url, tmp],
        {
          cwd: this.opts.cacheDir,
          signal: ro.signal,
          authHeader,
          timeoutMs: 900_000,
        },
      );
      // Bare clones keep only branches; make fetches of PR refs and SHAs possible.
      await this.git.run(["config", "remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"], {
        cwd: tmp,
      });
      rmSync(dir, { recursive: true, force: true });
      const { renameSync } = await import("node:fs");
      renameSync(tmp, dir);
    } catch (e) {
      rmSync(tmp, { recursive: true, force: true });
      throw e;
    }
    return repo;
  }
}
