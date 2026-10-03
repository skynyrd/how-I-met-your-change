import { type ChangeMeta, EngineError, type Person, type SourceRef } from "@himyc/schema";
import { GitRunner } from "./git";
import { GitRepo } from "./repo";
import type { ChangeSource, RawChange, ResolveOptions } from "./types";

type LocalRef = Extract<SourceRef, { kind: "local-commit" | "local-range" }>;

/**
 * Local repositories (Q4). Strictly read-only (D4.9): no checkout, no index or
 * worktree changes, no fetches.
 */
export class LocalGitSource implements ChangeSource {
  constructor(private readonly git = new GitRunner()) {}

  async resolve(ref: SourceRef, opts: ResolveOptions = {}): Promise<RawChange> {
    if (ref.kind !== "local-commit" && ref.kind !== "local-range")
      throw new Error(`LocalGitSource cannot resolve ${ref.kind}`);
    opts.onProgress?.({ phase: "resolving" });

    const top = await this.git.run(["rev-parse", "--show-toplevel"], {
      cwd: ref.repoPath,
      signal: opts.signal,
      allowFailure: true,
    });
    if (!top)
      throw new EngineError("SOURCE_NOT_FOUND", `${ref.repoPath} is not inside a git repository`, {
        hint: "Run himyc from inside a git repository, or pass a repository path.",
      });
    const repo = new GitRepo(top.trim(), this.git, opts.signal);
    const resolved = await this.resolveRange(repo, ref);

    opts.onProgress?.({ phase: "diffing" });
    const unifiedDiff = await repo.diff(resolved.base, resolved.head);
    if (!unifiedDiff.trim())
      throw new EngineError("CHANGE_EMPTY", "This change has no differences to explain", {
        hint: "Pick a commit or range that changes files.",
      });

    opts.onProgress?.({ phase: "metadata" });
    const commits = await repo.log(resolved.logBase, resolved.head);
    const authors = dedupeAuthors(commits.map((c) => c.author));
    const last = commits[commits.length - 1];
    const meta: ChangeMeta = {
      title:
        resolved.title ??
        (commits.length === 1 ? commits[0]!.subject : (last?.subject ?? "Changes")),
      authors,
      baseSha: resolved.base,
      headSha: resolved.head,
      commits,
      linkedIssues: [],
    };
    if (commits.length === 1 && commits[0]!.body) meta.description = commits[0]!.body;
    if (last?.date) meta.createdAt = last.date;
    if (resolved.mergeBaseSha) meta.mergeBaseSha = resolved.mergeBaseSha;

    opts.onProgress?.({ phase: "context" });
    return {
      source: resolved.ref,
      meta,
      unifiedDiff,
      files: repo.accessor(resolved.base, resolved.head),
      repoContext: await repo.repoContext(resolved.head),
      warnings: resolved.isMerge ? [MERGE_WARNING] : [],
    };
  }

  private async resolveRange(repo: GitRepo, ref: LocalRef) {
    if (ref.kind === "local-range") {
      const head = await repo.mustRevParse(ref.head);
      const baseTip = await repo.mustRevParse(ref.base);
      const base = ref.mergeBase ? await repo.mergeBase(baseTip, head) : baseTip;
      return {
        ref,
        base,
        head,
        logBase: base,
        title: undefined as string | undefined,
        mergeBaseSha: ref.mergeBase ? base : undefined,
        isMerge: false,
      };
    }

    // A branch name other than the default branch means "this branch's work" (like a PR).
    const branchSha = await repo.revParse(`refs/heads/${ref.rev}`);
    if (branchSha && ref.rev !== "HEAD") {
      const def = await defaultBranch(repo);
      if (def && def !== ref.rev) {
        const defSha = await repo.mustRevParse(def);
        const base = await repo.mergeBase(defSha, branchSha);
        if (base !== branchSha) {
          const asRange: LocalRef = {
            kind: "local-range",
            repoPath: ref.repoPath,
            base: def,
            head: ref.rev,
            mergeBase: true,
          };
          return {
            ref: asRange,
            base,
            head: branchSha,
            logBase: base,
            title: `Branch ${ref.rev}`,
            mergeBaseSha: base,
            isMerge: false,
          };
        }
      }
    }

    const head = await repo.mustRevParse(ref.rev);
    const isMerge = (await repo.parentCount(head)) > 1;
    const base = await repo.firstParent(head);
    return {
      ref,
      base,
      head,
      logBase: base,
      title: undefined as string | undefined,
      mergeBaseSha: undefined,
      isMerge,
    };
  }
}

export const MERGE_WARNING = {
  code: "MERGE_COMMIT",
  message: "This is a merge commit; it is explained against its first parent.",
};

async function defaultBranch(repo: GitRepo): Promise<string | null> {
  const remoteHead = await repo.run(
    ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"],
    {
      allowFailure: true,
    },
  );
  if (remoteHead?.trim()) return remoteHead.trim().replace(/^origin\//, "");
  for (const name of ["main", "master", "trunk", "develop"]) {
    if (await repo.revParse(`refs/heads/${name}`)) return name;
  }
  return null;
}

function dedupeAuthors(people: Person[]): Person[] {
  const seen = new Map<string, Person>();
  for (const p of people) {
    const key = (p.email ?? p.name).toLowerCase();
    if (!seen.has(key)) seen.set(key, p);
  }
  return [...seen.values()];
}
