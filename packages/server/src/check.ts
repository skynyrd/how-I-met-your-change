// Checks a story request before a job starts, so a mistyped input is answered
// on the page it was typed on (in the browser's words), not on a stopped run.
// Read-only: `git rev-parse` only, with GitRunner's fixed safe configuration.
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, resolve } from "node:path";
import { type CreateStoryRequest, EngineError, type SourceRef } from "@himyc/schema";
import { assertSafeRevs, GitRunner, parseInput } from "@himyc/sources";

const git = new GitRunner();

/** Typed like a folder: "/x", "~/x", "./x", "../x", ".", "..", "C:\x". */
const PATH_LIKE = /^(?:~(?=$|[\\/])|\/|\.{1,2}(?=$|[\\/])|[A-Za-z]:[\\/])/;

const expandHome = (p: string) => p.replace(/^~(?=$|[\\/])/, homedir());

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** The folder a path-like input names when it doesn't exist ("~/x@main" → "~/x"), else null. */
function missingFolder(input: string, cwd: string): string | null {
  const dir = (p: string) => isDir(resolve(cwd, expandHome(p)));
  if (dir(input)) return null;
  const spaced = /^(\S+)\s+\S+$/.exec(input);
  if (spaced && dir(spaced[1]!)) return null;
  const at = /^(.+)@[^@/\s][^@\s]*$/.exec(input);
  if (at && dir(at[1]!)) return null;
  return spaced?.[1] ?? at?.[1] ?? input;
}

/** parseInput's reasons, as the home page says them. */
const REASONS: Record<string, string> = {
  "it is neither a GitHub link nor a local repository/revision":
    "isn't a GitHub link, a folder or a revision",
  "only github.com URLs are supported for now": "isn't a github.com link (the only kind for now)",
  "not a valid URL": "isn't a valid link",
  "the URL doesn't name a repository": "doesn't name a repository",
  "link to a pull request, a commit or a compare view":
    "isn't a link to a pull request, a commit or a compare view",
  "compare URLs need the form base...head": "needs the form base...head",
  "that doesn't look like a git revision": "doesn't look like a git revision",
  "the input is empty": "is empty",
};

export function inBrowserWords(message: string): string {
  const m = /^Can't use "([\s\S]*)": ([\s\S]*)$/.exec(message);
  if (!m) return message;
  const reason = REASONS[m[2]!];
  return reason ? `“${m[1]}” ${reason}` : `“${m[1]}”: ${m[2]}`;
}

/** The top of the git repository a folder is in, or null. */
export async function repoTop(dir: string): Promise<string | null> {
  if (!isDir(dir)) return null;
  const top = await git
    .run(["rev-parse", "--show-toplevel"], { cwd: dir, allowFailure: true })
    .catch(() => null);
  return top?.trim() || null;
}

/** The repository himyc started in (where bare revisions are read), or null. */
export async function cwdRepo(cwd = process.cwd()): Promise<{ name: string; root: string } | null> {
  const root = await repoTop(cwd);
  return root ? { name: basename(root), root } : null;
}

const notFound = (message: string, path: string) =>
  new EngineError("SOURCE_NOT_FOUND", message, { details: { path } });

/**
 * Resolves and checks a request synchronously (before any job): the input
 * parses, and for a local change the folder exists, is a git repository, and
 * every revision names a commit. GitHub inputs pass through to the job.
 * Throws an `EngineError` in the browser's words; returns the source to read.
 */
export async function checkRequest(
  req: Pick<CreateStoryRequest, "input" | "source">,
  cwd = process.cwd(),
): Promise<SourceRef> {
  let ref: SourceRef;
  let bare = false;
  if (req.source) {
    ref = req.source;
    try {
      assertSafeRevs(ref);
    } catch (e) {
      throw new EngineError("INPUT_INVALID", inBrowserWords((e as Error).message));
    }
  } else {
    const input = req.input.trim();
    const missing = PATH_LIKE.test(input) ? missingFolder(input, cwd) : null;
    if (missing) throw notFound(`No folder at ${missing}`, resolve(cwd, expandHome(missing)));
    try {
      ref = parseInput(input, cwd);
    } catch (e) {
      throw new EngineError(
        "INPUT_INVALID",
        e instanceof EngineError ? inBrowserWords(e.message) : "That input can't be read",
        {
          hint: "Paste a pull request or commit link, a folder, or a revision such as HEAD~1 or main...feature.",
        },
      );
    }
    bare = "repoPath" in ref && ref.repoPath === cwd && !PATH_LIKE.test(input);
  }
  if (ref.kind !== "local-commit" && ref.kind !== "local-range") return ref;

  if (!isAbsolute(ref.repoPath) || !isDir(ref.repoPath))
    throw notFound(`No folder at ${ref.repoPath}`, ref.repoPath);
  const top = await repoTop(ref.repoPath);
  if (!top)
    throw notFound(
      bare
        ? `Revisions are read in the folder himyc started in (${ref.repoPath}), which isn't a git repository. Browse to pick one.`
        : "This folder isn't a git repository. Browse to pick one.",
      ref.repoPath,
    );
  for (const rev of ref.kind === "local-commit" ? [ref.rev] : [ref.base, ref.head]) {
    const sha = await git
      .run(["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], {
        cwd: top,
        allowFailure: true,
      })
      .catch(() => null);
    if (!sha?.trim()) throw notFound(`“${rev}” is not a commit in ${basename(top)}`, top);
  }
  return ref;
}
