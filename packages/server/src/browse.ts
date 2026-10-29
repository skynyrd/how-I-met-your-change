// Repository browser (local, read-only): directories, branches and commits, so
// a story can be started from the browser. Only directory names are listed,
// never file contents, and git runs with hooks disabled (GitRunner's fixed config).
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
  type BranchSummary,
  type CommitSummary,
  type DirListing,
  EngineError,
  type RepoSummary,
} from "@himyc/schema";
import { GitRunner, isSafeRev } from "@himyc/sources";

const git = new GitRunner();
const SEP = "\u001f";

/** An absolute path from what was typed (`~` is the home folder); none: the home folder. */
export function absolute(path: string | undefined): string {
  const p = path?.trim() ? path.trim().replace(/^~(?=$|[\\/])/, homedir()) : homedir();
  if (!isAbsolute(p)) throw new EngineError("INPUT_INVALID", "Use an absolute path");
  return resolve(p);
}

const isRepo = (dir: string) => existsSync(join(dir, ".git"));

export function listDir(path: string | undefined, recent: string[]): DirListing {
  const dir = absolute(path);
  let names: string[];
  try {
    if (!statSync(dir).isDirectory()) throw new Error("not a directory");
    names = readdirSync(dir);
  } catch {
    throw new EngineError("SOURCE_NOT_FOUND", `Can't open ${dir}`);
  }
  const entries = names
    .filter((n) => !n.startsWith(".") && n !== "node_modules")
    .flatMap((name) => {
      const full = join(dir, name);
      try {
        return statSync(full).isDirectory() ? [{ name, path: full, isRepo: isRepo(full) }] : [];
      } catch {
        return [];
      }
    })
    .sort((a, b) => Number(b.isRepo) - Number(a.isRepo) || a.name.localeCompare(b.name));
  const parent = dirname(dir);
  return {
    path: dir,
    parent: parent === dir ? null : parent,
    home: homedir(),
    isRepo: isRepo(dir),
    entries,
    recent: recent.filter((r) => existsSync(r)),
  };
}

async function repoRoot(path: string | undefined): Promise<string> {
  const dir = absolute(path);
  const top = await git.run(["rev-parse", "--show-toplevel"], { cwd: dir, allowFailure: true });
  if (!top) throw new EngineError("SOURCE_NOT_FOUND", `${dir} is not a git repository`);
  return top.trim();
}

export async function repoSummary(path: string | undefined): Promise<RepoSummary> {
  const root = await repoRoot(path);
  const run = (args: string[]) => git.run(args, { cwd: root, allowFailure: true });
  const head = (await run(["rev-parse", "HEAD"]))?.trim() ?? "";
  const branch = (await run(["symbolic-ref", "--quiet", "--short", "HEAD"]))?.trim() || null;
  const out =
    (await run([
      "for-each-ref",
      "--sort=-committerdate",
      "--count=200",
      `--format=%(refname:short)${SEP}%(objectname)${SEP}%(contents:subject)${SEP}%(committerdate:iso-strict)${SEP}%(HEAD)`,
      "refs/heads",
    ])) ?? "";
  const branches: BranchSummary[] = out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [name = "", sha = "", subject = "", date = "", current = ""] = l.split(SEP);
      return { name, sha, subject, date, current: current === "*" };
    });
  const originHead = (await run(["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]))
    ?.trim()
    .replace(/^origin\//, "");
  const defaultBranch =
    [originHead, "main", "master", "trunk", "develop"].find(
      (b) => b && branches.some((x) => x.name === b),
    ) ?? null;
  return { root, name: basename(root), branch, headSha: head, defaultBranch, branches };
}

/** The commit a revision names in a repository (read-only), or a SOURCE_NOT_FOUND in plain words. */
export async function repoRev(
  path: string | undefined,
  ref: string,
): Promise<{ sha: string; short: string }> {
  if (!isSafeRev(ref)) throw new EngineError("INPUT_INVALID", "That isn't a git revision");
  const root = await repoRoot(path);
  const sha = (
    await git.run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], {
      cwd: root,
      allowFailure: true,
    })
  )?.trim();
  if (!sha)
    throw new EngineError("SOURCE_NOT_FOUND", `“${ref}” is not a commit in ${basename(root)}`);
  return { sha, short: sha.slice(0, 7) };
}

export async function repoLog(
  path: string | undefined,
  ref = "HEAD",
  limit = 50,
  skip = 0,
): Promise<CommitSummary[]> {
  if (!isSafeRev(ref)) throw new EngineError("INPUT_INVALID", "That isn't a git revision");
  const root = await repoRoot(path);
  const out = await git.run(
    [
      "log",
      `--max-count=${Math.min(Math.max(1, limit), 200)}`,
      `--skip=${Math.max(0, skip)}`,
      `--format=%H${SEP}%h${SEP}%s${SEP}%an${SEP}%aI${SEP}%D${SEP}%P`,
      ref,
      "--",
    ],
    { cwd: root, allowFailure: true },
  );
  if (out === null) throw new EngineError("SOURCE_NOT_FOUND", `No history for ${ref}`);
  return out
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const [sha = "", short = "", subject = "", author = "", date = "", refs = "", parents = ""] =
        l.split(SEP);
      return {
        sha,
        short,
        subject,
        author,
        date,
        refs: refs ? refs.split(", ").filter(Boolean) : [],
        parents: parents.split(" ").filter(Boolean).length,
      };
    });
}
