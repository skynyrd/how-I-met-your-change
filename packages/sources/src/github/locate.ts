import { existsSync } from "node:fs";
import { EngineError, type GitHubPrRef, type SourceRef } from "@himyc/schema";
import { GitRunner } from "../git";
import { GitRepo } from "../repo";
import type { GitHubApi } from "./api";

export interface LocatedRange {
  /** The change as the local repository reads it. */
  source: SourceRef;
  repoPath: string;
  title: string;
  commitCount: number;
  commits: { sha: string; subject: string; author: string }[];
}

type GitHubRef = Extract<SourceRef, { kind: "github-pr" | "github-commit" | "github-compare" }>;

/**
 * Finds a GitHub change in a repository the user already has, by its commit
 * ids (nothing is cloned or fetched). The commit ids come from GitHub's API
 * and the proof that this is the right repository is that they exist in it.
 */
export async function locateChange(
  api: GitHubApi,
  ref: GitHubRef,
  folder: string,
  opts: { git?: GitRunner; signal?: AbortSignal } = {},
): Promise<LocatedRange> {
  const git = opts.git ?? new GitRunner();
  if (!existsSync(folder))
    throw new EngineError("SOURCE_NOT_FOUND", `No folder at ${folder}`, {
      details: { path: folder },
    });
  const top = await git
    .run(["rev-parse", "--show-toplevel"], { cwd: folder, signal: opts.signal, allowFailure: true })
    .catch(() => null);
  if (!top?.trim())
    throw new EngineError("SOURCE_NOT_FOUND", "This folder isn't a git repository", {
      hint: "Pick the folder where you cloned the repository.",
      details: { path: folder },
    });
  const repo = new GitRepo(top.trim(), git, opts.signal);
  const { owner, repo: name } = ref;
  const missing = (what: string, fetch: string) =>
    new EngineError("SOURCE_NOT_FOUND", `This repository doesn't have ${what} yet`, {
      hint: `Make sure this is a copy of ${owner}/${name}, then run \`${fetch}\` in it and try again.`,
      details: { path: repo.dir },
    });

  let base: string;
  let head: string;
  let title: string;
  let source: SourceRef;
  if (ref.kind === "github-pr") {
    const pr = await api.pull(owner, name, ref.number, opts.signal);
    title = pr.title;
    const tip = await repo.revParse(pr.head.sha);
    if (!tip) {
      // a merged pull request may only exist here as the commit it became
      const merged = pr.merged_at && pr.merge_commit_sha;
      const sha = merged ? await repo.revParse(pr.merge_commit_sha!) : null;
      if (!sha)
        throw missing(
          `commit ${pr.head.sha.slice(0, 7)}`,
          `git fetch origin pull/${ref.number}/head`,
        );
      return commitRange(repo, sha, title, {
        host: ref.host,
        owner,
        repo: name,
        number: ref.number,
      });
    }
    head = tip;
    const baseTip = await repo.revParse(pr.base.sha);
    if (baseTip) base = await repo.mergeBase(baseTip, head);
    else if (pr.commits && (await repo.revParse(`${head}~${pr.commits}`)))
      base = (await repo.revParse(`${head}~${pr.commits}`))!;
    else throw missing(`commit ${pr.base.sha.slice(0, 7)}`, "git fetch origin");
    source = {
      kind: "local-range",
      repoPath: repo.dir,
      base,
      head,
      enrichedFrom: { host: ref.host, owner, repo: name, number: ref.number },
    };
  } else if (ref.kind === "github-commit") {
    const c = await api.commit(owner, name, ref.sha, opts.signal);
    const sha = await repo.revParse(c.sha);
    if (!sha) throw missing(`commit ${c.sha.slice(0, 7)}`, "git fetch origin");
    return commitRange(repo, sha, c.commit.message.split("\n")[0] ?? c.sha);
  } else {
    const tip = async (n: string) =>
      (await repo.revParse(n)) ?? (await repo.revParse(`origin/${n}`));
    const [b, h] = [await tip(ref.base), await tip(ref.head)];
    if (!b || !h) throw missing(`“${b ? ref.head : ref.base}”`, "git fetch origin");
    head = h;
    base = await repo.mergeBase(b, h);
    title = `${ref.base}...${ref.head}`;
    source = { kind: "local-range", repoPath: repo.dir, base, head };
  }
  return { source, repoPath: repo.dir, title, ...(await summary(repo, base, head)) };
}

async function commitRange(
  repo: GitRepo,
  sha: string,
  title: string,
  from?: GitHubPrRef,
): Promise<LocatedRange> {
  const source: SourceRef = {
    kind: "local-commit",
    repoPath: repo.dir,
    rev: sha,
    ...(from ? { enrichedFrom: from } : {}),
  };
  return {
    source,
    repoPath: repo.dir,
    title,
    ...(await summary(repo, await repo.firstParent(sha), sha)),
  };
}

async function summary(repo: GitRepo, base: string, head: string) {
  const all = await repo.log(base, head, 250);
  return {
    commitCount: all.length,
    commits: all.slice(-5).map((c) => ({ sha: c.sha, subject: c.subject, author: c.author.name })),
  };
}
